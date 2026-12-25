"""模型定價（美元／百萬 token），用來把不同公司的用量換算成同一把尺。

來源（2026-12-26 逐項核對）：
  https://platform.claude.com/docs/en/about-claude/pricing
  https://developers.openai.com/api/docs/pricing
訂閱方案不會真的照這個金額收費；這裡只當作可互相比較的「約當費用」。
"""
import re

AS_OF = "2026-12-26"

#            輸入,  快取讀取, 快取寫入5分, 快取寫入1時, 輸出
_CLAUDE = {
    "claude-fable-5-2": (8, 0.20, 10, 16, 40), "claude-mythos-5-2": (8, 0.20, 10, 16, 40),
    "claude-fable-5-1": (10, 0.25, 12.5, 20, 50), "claude-mythos-5-1": (10, 0.25, 12.5, 20, 50),
    "claude-fable-5": (10, 1, 12.5, 20, 50), "claude-mythos-5": (10, 1, 12.5, 20, 50),
    "claude-opus-5-6": (4, 0.20, 5, 8, 20), "claude-opus-5-5": (4, 0.20, 5, 8, 20),
    "claude-opus-5": (5, 0.5, 6.25, 10, 25), "claude-opus-4-8": (5, 0.5, 6.25, 10, 25),
    "claude-opus-4-7": (5, 0.5, 6.25, 10, 25), "claude-opus-4-6": (5, 0.5, 6.25, 10, 25),
    "claude-opus-4-5": (5, 0.5, 6.25, 10, 25), "claude-opus-4-1": (15, 1.5, 18.75, 30, 75),
    "claude-opus-4": (15, 1.5, 18.75, 30, 75),
    "claude-sonnet-5-6": (2, 0.10, 2.5, 4, 10), "claude-sonnet-5-5": (2, 0.10, 2.5, 4, 10),
    "claude-sonnet-5": (2, 0.20, 2.5, 4, 10), "claude-sonnet-4-6": (3, 0.30, 3.75, 6, 15),
    "claude-sonnet-4-5": (3, 0.30, 3.75, 6, 15), "claude-sonnet-4": (3, 0.30, 3.75, 6, 15),
    "claude-haiku-5-5": (0.10, 0.01, 0.125, 0.20, 0.50), "claude-haiku-4-5": (1, 0.10, 1.25, 2, 5),
}
_GPT = {
    "gpt-6.3-astra": (8, 0.40, 10, 20, 40), "gpt-6.2-astra": (8, 0.40, 10, 20, 40),
    "gpt-6.2-sol": (2, 0.10, 2.5, 5, 10), "gpt-6.1-terra": (1, 0.05, 1.25, 2.5, 5),
    "gpt-6.1-sol": (2, 0.10, 2.5, 5, 10), "gpt-6-astra": (10, 1, 12.5, 25, 50),
    "gpt-6-sol": (2, 0.20, 2.5, 5, 10), "gpt-6-luna": (0.10, 0.01, 0.125, 0.25, 0.50),
    "gpt-5.6-sol": (5, 0.50, 6.25, 12.5, 30), "gpt-5.6-terra": (2, 0.20, 2.5, 5, 12),
    "gpt-5.6-luna": (0.20, 0.02, 0.25, 0.5, 1.20), "gpt-5.5": (5, 0.50, 5, 5, 30),
    "gpt-5.4": (2.5, 0.25, 2.5, 2.5, 15), "gpt-5.4-mini": (0.75, 0.075, 0.75, 0.75, 4.5),
    "gpt-5.4-nano": (0.20, 0.02, 0.20, 0.20, 1.25), "gpt-5.2": (1.75, 0.175, 1.75, 1.75, 14),
    "gpt-5.1": (1.25, 0.125, 1.25, 1.25, 10), "gpt-4.1": (2, 0.5, 2, 2, 8),
    "gpt-4.1-mini": (0.4, 0.1, 0.4, 0.4, 1.6), "gpt-4o": (2.5, 1.25, 2.5, 2.5, 10),
    "gpt-4o-mini": (0.15, 0.075, 0.15, 0.15, 0.6),
}
BUILTIN = dict(_CLAUDE, **_GPT)
_LONG_GPT = re.compile(r"^gpt-(6|5\.6|5\.5|5\.4$)")

overrides = {}   # 使用者在設定頁自訂的價格，格式同上


def find(model):
    """回傳 (輸入, 快取讀, 寫5分, 寫1時, 輸出)；查不到回 None。"""
    name = (model or "").split("/")[-1].split("[")[0].lower()
    for table in (overrides, BUILTIN):
        if model in table:
            return tuple(table[model])
        if name in table:
            return tuple(table[name])
    # 帶日期尾碼的版本，例如 claude-haiku-4-5-20251001
    base = re.sub(r"[-@]\d{8}$", "", name)
    return BUILTIN.get(base)


def cost(model, inp, cache_read, w5, w1, out, fast=False):
    p = find(model)
    if p is None:
        return None
    prompt = inp + cache_read + w5 + w1
    ki = ko = 1.0
    name = (model or "").lower()
    if name.startswith("claude-haiku-5-5") and prompt > 100_000:
        ki = ko = 5.0
    elif _LONG_GPT.match(name) and prompt > 272_000:
        ki, ko = 2.0, 1.5
    if fast and name.startswith("claude"):
        ki, ko = ki * 2, ko * 2
    return (ki * (inp * p[0] + cache_read * p[1] + w5 * p[2] + w1 * p[3]) + ko * out * p[4]) / 1e6
