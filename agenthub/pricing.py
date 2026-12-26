"""把 token 換算成約當費用（美元），用來把不同公司的用量放在同一把尺上。

價格在 vendors.json，附日期和出處。訂閱方案不會真的照這個金額收費；這裡只當作可互相比較的「約當費用」。
"""
import re

from . import vendors

overrides = {}   # 使用者在設定頁自訂的價格：輸入、快取讀取、快取寫入 5 分鐘、快取寫入 1 小時、輸出


def find(model):
    """回傳 (輸入, 快取讀, 寫5分, 寫1時, 輸出)；查不到回 None。"""
    name = (model or "").split("/")[-1].split("[")[0].lower()
    for table in (overrides, vendors.NOW["prices"]):
        if model in table:
            return tuple(table[model])
        if name in table:
            return tuple(table[name])
    # 帶日期尾碼的版本，例如 claude-haiku-4-5-20251001
    return vendors.NOW["prices"].get(re.sub(r"[-@]\d{8}$", "", name))


def cost(model, inp, cache_read, w5, w1, out, fast=False):
    p = find(model)
    if p is None:
        return None
    prompt, name, ki, ko = inp + cache_read + w5 + w1, (model or "").lower(), 1.0, 1.0
    for r in vendors.NOW["long"]:
        if prompt > r["over"] and vendors.fits(r["models"], name):
            ki, ko = r["in"], r["out"]
            break
    for r in vendors.NOW["fast"] if fast else ():
        if vendors.fits(r["models"], name):
            ki, ko = ki * r["times"], ko * r["times"]
            break
    return (ki * (inp * p[0] + cache_read * p[1] + w5 * p[2] + w1 * p[3]) + ko * out * p[4]) / 1e6
