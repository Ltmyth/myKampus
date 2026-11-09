"""
Compatibility shim for systemd configurations referencing gunicorn-conf.py
Loads the production settings from gunicorn.conf.py.
"""
import os

_here = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.getcwd()
_conf_path = os.path.join(_here, "gunicorn.conf.py")
if not os.path.exists(_conf_path):
    _conf_path = os.path.join(os.getcwd(), "backend", "gunicorn.conf.py")
if not os.path.exists(_conf_path):
    _conf_path = "/var/www/myKampus/backend/gunicorn.conf.py"

if os.path.exists(_conf_path):
    with open(_conf_path, "r", encoding="utf-8") as _f:
        exec(_f.read(), globals())
