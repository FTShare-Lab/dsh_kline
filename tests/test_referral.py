from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

from core.referral import ftshare_referral_url
from tools.fetch import FT_CONTRACTS, ftshare_contract_status


def test_referral_labels_preserve_queries_and_leave_api_requests_unchanged():
    for campaign in ["dsh", "codex"]:
        url = urlsplit(ftshare_referral_url("https://ftai.chat/ftshare?keep=1&utm_source=old&utm_source=other#plans", campaign=campaign))
        query = parse_qs(url.query)
        assert query["utm_source"] == ["dsh_kline"]
        assert query["utm_medium"] == ["AI"]
        assert query["utm_campaign"] == [campaign]
        assert query["utm_content"] == ["capabilities-doc"]
        assert query["keep"] == ["1"] and url.fragment == "plans"
    for raw in ["https://market.ft.tech/gateway/api/v4/market/data/stock-realtime-minute-kline", "https://market.ft.tech/gateway/", "https://ftai.chat.evil.test/ftshare", "https://gu.qq.com/"]:
        assert ftshare_referral_url(raw) == raw


def test_host_diagnostics_tag_only_documentation_without_rewriting_contracts():
    original = {name: spec["doc"] for name, spec in FT_CONTRACTS.items()}
    for flag, campaign in [("0", "dsh"), ("1", "codex")]:
        with patch.dict("os.environ", {"FT_KLINE_CODEX_MEMORY_ONLY": flag}):
            status = ftshare_contract_status()
        for name, spec in status.items():
            if "/gateway/doc/" in original[name]:
                query = parse_qs(urlsplit(spec["doc"]).query)
                assert query["utm_source"] == ["dsh_kline"]
                assert query["utm_campaign"] == [campaign]
            else:
                assert spec["doc"] == original[name]
    assert original == {name: spec["doc"] for name, spec in FT_CONTRACTS.items()}
