"""MCP（Streamable HTTP）端點：Claude Code 與 Codex 用它呼叫指揮台工具。"""
from . import __version__, tools
from .i18n import tr

KNOWN = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")


def handle(hub, ctx, req):
    """處理一則 JSON-RPC 訊息；通知類回傳 None。"""
    rid, method, params = req.get("id"), req.get("method"), req.get("params") or {}
    if rid is None:
        return None
    if method == "initialize":
        want = params.get("protocolVersion")
        result = {"protocolVersion": want if want in KNOWN else KNOWN[0], "capabilities": {"tools": {}},
                  "serverInfo": {"name": "agenthub", "version": __version__},
                  "instructions": tr("AgentHub 指揮台：用來和其他公司的 AI 隊友傳訊息、傳檔案、分派任務與查看用量。")}
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": tools.visible(ctx.is_leader, getattr(ctx, "split", False), getattr(ctx, "helper", False))}
    elif method == "tools/call":
        # 替別人的團隊工作時，工具由那邊的指揮台執行
        call = getattr(ctx, "call_tool", None) or (lambda n, a: hub.call_tool(ctx, n, a))
        text, bad = call(params.get("name"), params.get("arguments") or {})
        result = {"content": [{"type": "text", "text": text}], "isError": bad}
    else:
        return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": "Method not found"}}
    return {"jsonrpc": "2.0", "id": rid, "result": result}
