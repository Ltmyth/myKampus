import contextvars
import ipaddress

_current_client_ip = contextvars.ContextVar('ciu_current_client_ip', default=None)


def _normalize_valid_ip(raw_value):
    """
    Safely normalize and validate an IPv4 or IPv6 address string.
    Handles proxy chains, optional whitespace, brackets, and IPv4:port pairs.
    Returns canonical IP string or None if invalid.
    """
    if not raw_value:
        return None
    val = str(raw_value).strip()
    if not val or val.lower() in ('unknown', 'none', 'null', '-'):
        return None

    # Handle bracketed IPv6 like [::1]:8000
    if val.startswith('['):
        end_idx = val.find(']')
        if end_idx != -1:
            val = val[1:end_idx]
    elif val.count(':') == 1 and '.' in val:
        # IPv4 with port, e.g. 41.210.145.22:54321
        val = val.split(':', 1)[0]

    # Strip IPv6 zone index if present (e.g. fe80::1%eth0)
    if '%' in val:
        val = val.split('%', 1)[0]

    try:
        parsed = ipaddress.ip_address(val)
        # Convert IPv4-mapped IPv6 (e.g. ::ffff:41.210.1.2) to clean IPv4
        if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped:
            return str(parsed.ipv4_mapped)
        return str(parsed)
    except ValueError:
        return None


def extract_client_ip(request):
    """
    Extract the accurate client IP across both local Windows development
    and Ubuntu/Nginx/Cloudflare reverse-proxy production environments.
    """
    if request is None:
        return None
    meta = getattr(request, 'META', None) or {}

    # 1. Cloudflare connecting IP (if behind Cloudflare)
    cf_ip = _normalize_valid_ip(meta.get('HTTP_CF_CONNECTING_IP'))
    if cf_ip:
        return cf_ip

    # 2. Standard reverse proxy X-Forwarded-For chain (leftmost valid IP is client)
    xff = meta.get('HTTP_X_FORWARDED_FOR')
    if xff:
        for part in str(xff).split(','):
            candidate = _normalize_valid_ip(part)
            if candidate:
                return candidate

    # 3. Nginx X-Real-IP header
    real_ip = _normalize_valid_ip(meta.get('HTTP_X_REAL_IP'))
    if real_ip:
        return real_ip

    # 4. Direct socket peer address
    return _normalize_valid_ip(meta.get('REMOTE_ADDR'))


def get_current_client_ip():
    """Return the validated client IP for the currently executing request, or None."""
    return _current_client_ip.get()


class RequestContextMiddleware:
    """
    Captures the real client IP for every incoming request into a thread-safe and
    async-safe ContextVar so SystemLog, ProctorSnapshot, and audit helpers always
    record accurate client IP addresses with zero hardcoded fallbacks.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        client_ip = extract_client_ip(request)
        token = _current_client_ip.set(client_ip)
        try:
            return self.get_response(request)
        finally:
            _current_client_ip.reset(token)
