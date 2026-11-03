export function getApiBaseUrl() {
  if (typeof window !== 'undefined') {
    const { hostname, origin } = window.location;
    // In browser on a hosted domain or remote IP (not localhost / 127.0.0.1)
    if (hostname && hostname !== 'localhost' && hostname !== '127.0.0.1') {
      // If NEXT_PUBLIC_API_URL is set to an external/remote domain (not localhost), use it
      if (process.env.NEXT_PUBLIC_API_URL && !process.env.NEXT_PUBLIC_API_URL.includes('localhost') && !process.env.NEXT_PUBLIC_API_URL.includes('127.0.0.1')) {
        return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
      }
      // Otherwise in hosted production, route via the reverse proxy at origin/api
      return `${origin}/api`;
    }
  }

  // Local development fallback
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  }
  return 'http://localhost:8000/api';
}

export const API_BASE_URL = getApiBaseUrl();

/**
 * Format raw HTML error pages (e.g. from Nginx 502/504) into clean human-readable text
 */
function cleanErrorMessage(rawText, status) {
  if (!rawText || typeof rawText !== 'string') {
    if (status === 504) return 'Gateway Timeout (504): The server connection timed out. Please check your network and retry.';
    if (status === 502) return 'Bad Gateway (502): The backend application server is momentarily restarting or updating. Please retry shortly.';
    if (status === 503) return 'Service Unavailable (503): Service is temporarily unavailable. Please retry in a few moments.';
    return `Server Error (${status || 'Unknown'}). Please try again.`;
  }

  const trimmed = rawText.trim();
  if (trimmed.startsWith('<html') || trimmed.startsWith('<!DOCTYPE') || trimmed.includes('<body')) {
    const titleMatch = trimmed.match(/<title>(.*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
    if (status === 504 || title.toLowerCase().includes('timeout')) {
      return 'Gateway Timeout (504): The server connection timed out. Please check your network and retry in a moment.';
    }
    if (status === 502 || title.toLowerCase().includes('bad gateway')) {
      return 'Bad Gateway (502): The backend application server is momentarily restarting or updating. Please retry shortly.';
    }
    if (status === 503) {
      return 'Service Unavailable (503): Service is temporarily unavailable. Please retry in a moment.';
    }
    return title ? `${title} (${status})` : `Server Error (${status}). Please try again shortly.`;
  }

  return trimmed;
}

export function getAccessToken() {
  if (typeof window !== 'undefined') {
    const tokensStr = localStorage.getItem('ciu_tokens');
    if (tokensStr) {
      try {
        const tokens = JSON.parse(tokensStr);
        return tokens?.access || '';
      } catch (e) {
        console.error("Error reading auth tokens", e);
      }
    }
  }
  return '';
}

export function downloadProtectedFile(endpoint) {
  const token = getAccessToken();
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const baseUrl = getApiBaseUrl();
  const separator = cleanEndpoint.includes('?') ? '&' : '?';
  const url = `${baseUrl}${cleanEndpoint}${separator}token=${encodeURIComponent(token)}`;
  if (typeof window !== 'undefined') {
    window.open(url, '_blank');
  }
}

export async function apiRequest(endpoint, options = {}) {
  const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}${cleanEndpoint}`;

  const isFormData = options.body instanceof FormData;
  const headers = { ...options.headers };

  if (!isFormData && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  } else if (isFormData) {
    delete headers['Content-Type']; // Let browser set multipart boundary automatically
  }

  // Inject Bearer token if present
  const token = getAccessToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const method = (options.method || 'GET').toUpperCase();
  const maxRetries = options.retries !== undefined ? options.retries : (method === 'GET' ? 2 : 0);
  const timeoutMs = options.timeout || (isFormData ? 90000 : 25000);

  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    // Merge consumer signal if passed
    if (options.signal) {
      options.signal.addEventListener('abort', () => controller.abort());
    }

    try {
      const response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });

      clearTimeout(timeoutTimer);

      const text = await response.text();
      let data = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch (e) {
          data = { detail: text };
        }
      }

      if (!response.ok) {
        // Handle transient 502/503/504 retries for idempotent GET requests
        if ([502, 503, 504].includes(response.status) && attempt < maxRetries) {
          await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
          continue;
        }

        let errorMessage = 'Request failed';
        if (data?.detail) {
          errorMessage = Array.isArray(data.detail) ? data.detail.join(' ') : cleanErrorMessage(data.detail, response.status);
        } else if (data?.message) {
          errorMessage = Array.isArray(data.message) ? data.message.join(' ') : cleanErrorMessage(data.message, response.status);
        } else if (data?.non_field_errors) {
          errorMessage = Array.isArray(data.non_field_errors) ? data.non_field_errors.join(' ') : data.non_field_errors;
        } else if (typeof data === 'object' && data !== null) {
          const values = Object.values(data).flat();
          errorMessage = values.length ? values.join(' ') : JSON.stringify(data);
        } else {
          errorMessage = cleanErrorMessage(text, response.status);
        }

        if (response.status === 401 && typeof window !== 'undefined') {
          if (!endpoint.includes('/auth/login/') && !endpoint.includes('/auth/verify_password/')) {
            localStorage.removeItem('ciu_tokens');
            localStorage.removeItem('ciu_user');
            if (errorMessage.toLowerCase().includes('session') || errorMessage.toLowerCase().includes('device')) {
              sessionStorage.setItem('ciu_session_termination_reason', errorMessage);
            }
          }
        }

        if ([502, 503, 504].includes(response.status) && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ciu:network-alert', {
            detail: { status: response.status, message: errorMessage, isTimeout: response.status === 504 }
          }));
        }

        throw new Error(errorMessage);
      }

      return data;
    } catch (err) {
      clearTimeout(timeoutTimer);

      const isAbort = err.name === 'AbortError' || err.message?.includes('aborted');
      const isNetworkErr = err.name === 'TypeError' || err.message?.includes('Failed to fetch') || err.message?.includes('NetworkError');

      if ((isAbort || isNetworkErr) && attempt < maxRetries) {
        await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }

      let formattedMessage = err.message || 'Request failed';
      if (isAbort) {
        formattedMessage = 'Request Timeout (Gateway / Connection): Connection to the server timed out. Please check your internet connection and retry.';
      } else if (isNetworkErr) {
        formattedMessage = 'Network Connection Error: Unable to reach the server. Please check your internet connectivity or retry.';
      }

      if ((isAbort || isNetworkErr) && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ciu:network-alert', {
          detail: { status: isAbort ? 504 : 0, message: formattedMessage, isTimeout: isAbort }
        }));
      }

      lastError = new Error(formattedMessage);
      break;
    }
  }

  throw lastError || new Error('Request could not be completed.');
}

export const api = {
  get: (endpoint, options) => apiRequest(endpoint, { method: 'GET', ...options }),
  post: (endpoint, body, options) => apiRequest(endpoint, { 
    method: 'POST', 
    body: body instanceof FormData ? body : (body !== undefined ? JSON.stringify(body) : undefined), 
    ...options 
  }),
  put: (endpoint, body, options) => apiRequest(endpoint, { 
    method: 'PUT', 
    body: body instanceof FormData ? body : JSON.stringify(body), 
    ...options 
  }),
  patch: (endpoint, body, options) => apiRequest(endpoint, { 
    method: 'PATCH', 
    body: body instanceof FormData ? body : JSON.stringify(body), 
    ...options 
  }),
  delete: (endpoint, options) => apiRequest(endpoint, { method: 'DELETE', ...options }),
};

// System Notice API Helpers
export async function getSystemNotice() {
  try {
    return await api.get('/system-notice/', { retries: 1 });
  } catch (e) {
    return { is_active: false };
  }
}

export async function updateSystemNotice(payload) {
  return await api.post('/system-notice/', payload);
}

export async function checkSystemHealth() {
  return await api.get('/health/', { timeout: 8000, retries: 1 });
}

export function formatUgandanTime(dateString) {
  if (!dateString) return 'Open Anytime';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return dateString;
  return date.toLocaleString('en-UG', {
    timeZone: 'Africa/Kampala',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }) + ' (EAT)';
}

// Convert input string from <input type="datetime-local"> ("YYYY-MM-DDTHH:mm")
// explicitly interpreting it as Ugandan Time (UTC+3 / Africa/Kampala)
export function getUgandanISOString(datetimeLocalStr) {
  if (!datetimeLocalStr) return null;
  const clean = datetimeLocalStr.trim();
  if (clean.length === 16) {
    return `${clean}:00+03:00`;
  }
  if (clean.length === 19) {
    return `${clean}+03:00`;
  }
  return new Date(clean).toISOString();
}

// Convert ISO string from backend into "YYYY-MM-DDTHH:mm" for <input type="datetime-local">
// formatted in Ugandan Time (UTC+3 / Africa/Kampala)
export function toUgandanDatetimeLocal(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  if (isNaN(date.getTime())) return '';
  
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Kampala',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
  
  const parts = formatter.formatToParts(date);
  const getPart = (type) => parts.find(p => p.type === type)?.value || '00';
  return `${getPart('year')}-${getPart('month')}-${getPart('day')}T${getPart('hour')}:${getPart('minute')}`;
}

// Get current Ugandan Time formatted as "YYYY-MM-DDTHH:mm"
export function getUgandanNowDatetimeLocal() {
  return toUgandanDatetimeLocal(new Date().toISOString());
}

