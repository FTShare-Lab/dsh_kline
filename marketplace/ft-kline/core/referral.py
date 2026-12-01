"""UTM for human-facing FTShare links, never for market-data requests."""
from __future__ import annotations

import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


def ftshare_referral_url(value: str, *, campaign: str = "dsh", content: str = "capabilities-doc") -> str:
    try:
        url = urlsplit(value)
        owned = url.scheme == "https" and not url.username and not url.password and not url.port and (
            url.hostname == "ftai.chat" and url.path.rstrip("/") in {"/ftshare", "/login", "/me/profile"}
            or url.hostname == "market.ft.tech" and url.path.startswith("/gateway/doc/")
            or url.hostname == "github.com" and re.match(r"^/FTShare-Lab/FTShare-(python-sdk|MCP)(/|$)", url.path, re.I)
        )
        if not owned:
            return value
        query = [(k, v) for k, v in parse_qsl(url.query, keep_blank_values=True)
                 if k not in {"utm_source", "utm_medium", "utm_campaign", "utm_content"}]
        query.extend([
            ("utm_source", "dsh_kline"), ("utm_medium", "AI"),
            ("utm_campaign", "codex" if campaign == "codex" else "dsh"),
            ("utm_content", content if re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", content) else "capabilities-doc"),
        ])
        return urlunsplit((url.scheme, url.netloc, url.path, urlencode(query), url.fragment))
    except (TypeError, ValueError):
        return value
