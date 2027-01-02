from __future__ import annotations

import json
from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
import pytest

from mikasa.agnes import AgnesService
from mikasa.config import Config
from mikasa.gemini import Attachment
from mikasa.nvidia import NvidiaError


def make_agnes_config(**overrides: Any) -> Config:
    values: dict[str, Any] = {
        "telegram_bot_token": "123456:AAFakeTokenForTests",
        "gemini_api_key": "fake-gemini-key",
        "agnes_api_key": "sk-agnes-test",
        "agnes_model": "agnes-utama",
        "agnes_api_base": "https://agnes.test",
    }
    values.update(overrides)
    return Config(**values)


def event(payload: object) -> str:
    return f"data: {json.dumps(payload)}\n\n"


DONE = "data: [DONE]\n\n"


def sse_response(events: list[str], status: int = 200) -> httpx.Response:
    return httpx.Response(
        status,
        content="".join(events).encode(),
        headers={"content-type": "text/event-stream"},
    )


def make_client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def collect(stream: AsyncIterator[str]) -> str:
    return "".join([piece async for piece in stream])


async def test_stream_reply_uses_agnes_endpoint_auth_model_and_image_payload():
    calls: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(
            {
                "url": str(request.url),
                "headers": request.headers,
                "body": json.loads(request.content),
            }
        )
        return sse_response(
            [
                event({"choices": [{"delta": {"content": "Halo "}}]}),
                event({"choices": [{"delta": {"content": "dari Agnes"}, "finish_reason": "stop"}]}),
                DONE,
            ]
        )

    config = make_agnes_config()
    async with make_client(handler) as client:
        service = AgnesService(config, client)
        text = await collect(
            service.stream_reply(
                model=config.agnes_model,
                history=[("user", "Halo"), ("model", "Hai")],
                prompt="Apa isinya?",
                attachments=[Attachment(data=b"ABC", mime_type="image/png")],
            )
        )

    assert text == "Halo dari Agnes"
    assert len(calls) == 1
    assert calls[0]["url"] == "https://agnes.test/v1/chat/completions"
    assert calls[0]["headers"]["authorization"] == "Bearer sk-agnes-test"
    body = calls[0]["body"]
    assert body["model"] == "agnes-utama"
    assert body["stream"] is True
    assert body["max_tokens"] == 4096
    assert body["chat_template_kwargs"] == {"enable_thinking": False}
    assert [tool["function"]["name"] for tool in body["tools"]] == ["web_search", "baca_url"]
    content = body["messages"][-1]["content"]
    assert content[0] == {
        "type": "image_url",
        "image_url": {"url": "data:image/png;base64,QUJD"},
    }
    assert content[1] == {"type": "text", "text": "Apa isinya?"}
    assert body["messages"][1:2] == [{"role": "user", "content": "Halo"}]
    assert all(message["role"] != "assistant" for message in body["messages"])
    assert "Hai" not in json.dumps(body["messages"])


async def test_stream_reply_can_enable_agnes_thinking():
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return sse_response([event({"choices": [{"delta": {"content": "Oke"}, "finish_reason": "stop"}]}), DONE])

    config = make_agnes_config(agnes_enable_thinking=True)
    async with make_client(handler) as client:
        service = AgnesService(config, client)
        text = await collect(service.stream_reply(model=config.agnes_model, history=[], prompt="Hai"))

    assert text == "Oke"
    assert "chat_template_kwargs" not in bodies[0]


async def test_stream_reply_reports_agnes_errors_with_its_name_and_env_key():
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            401,
            content=json.dumps({"error": {"message": "Invalid API key", "code": 401}}).encode(),
            headers={"content-type": "application/json"},
        )

    config = make_agnes_config()
    async with make_client(handler) as client:
        service = AgnesService(config, client)
        with pytest.raises(NvidiaError) as excinfo:
            await collect(service.stream_reply(model=config.agnes_model, history=[], prompt="Hai"))

    assert excinfo.value.kind == "auth"
    assert "Agnes AI" in excinfo.value.user_message
    assert "AGNES_API_KEY" in excinfo.value.user_message


async def test_system_instruction_includes_memory_context():
    config = make_agnes_config()
    async with make_client(lambda request: httpx.Response(500)) as client:
        service = AgnesService(config, client)
        instruction = service.system_instruction(system_context="MEMORI: @budi suka kopi")
        assert "MEMORI: @budi suka kopi" in instruction
