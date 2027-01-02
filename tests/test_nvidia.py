from __future__ import annotations

import json
from collections.abc import AsyncIterator, Callable
from typing import Any

import httpx
import pytest

from mikasa.config import Config
from mikasa.gemini import Attachment, GeminiError, GeminiImageError
from mikasa.nvidia import NvidiaError, NvidiaService


def make_nvidia_config(**overrides: Any) -> Config:
    values: dict[str, Any] = {
        "telegram_bot_token": "123456:AAFakeTokenForTests",
        "gemini_api_key": "fake-gemini-key",
        "nvidia_api_key": "nvapi-test",
        "nvidia_model": "nvidia/utama",
        "nvidia_api_base": "https://nv.test",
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


def json_response(body: object, status: int = 200) -> httpx.Response:
    return httpx.Response(
        status,
        content=json.dumps(body).encode(),
        headers={"content-type": "application/json"},
    )


def make_client(handler: Callable[[httpx.Request], httpx.Response]) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def collect(stream: AsyncIterator[str]) -> str:
    return "".join([piece async for piece in stream])


async def test_stream_reply_streams_content_ignores_reasoning_and_sends_openai_payload():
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
                event({"choices": [{"delta": {"reasoning_content": "berpikir dulu"}}]}),
                event({"choices": [{"delta": {"content": "Halo "}}]}),
                event({"choices": [{"delta": {"content": "dunia!"}, "finish_reason": "stop"}]}),
                DONE,
            ]
        )

    config = make_nvidia_config()
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        text = await collect(
            service.stream_reply(
                model=config.nvidia_model,
                history=[("user", "Halo"), ("model", "Hai"), ("user", "   ")],
                prompt="Apa kabar?",
            )
        )

    assert text == "Halo dunia!"
    assert len(calls) == 1
    assert calls[0]["url"] == "https://nv.test/v1/chat/completions"
    assert calls[0]["headers"]["authorization"] == "Bearer nvapi-test"
    body = calls[0]["body"]
    assert body["model"] == "nvidia/utama"
    assert body["stream"] is True
    assert body["max_tokens"] == 4096
    assert body["chat_template_kwargs"] == {"enable_thinking": False}
    assert body["tool_choice"] == "auto"
    assert [tool["function"]["name"] for tool in body["tools"]] == ["web_search", "baca_url"]
    assert body["messages"][0]["role"] == "system"
    assert "Mikasa Ackerman" in body["messages"][0]["content"]
    assert "web_search" in body["messages"][0]["content"]
    assert body["messages"][1:] == [
        {"role": "user", "content": "Halo"},
        {"role": "user", "content": "Apa kabar?"},
    ]
    assert all(message["role"] != "assistant" for message in body["messages"])
    assert "Hai" not in json.dumps(body["messages"])


async def test_stream_reply_omits_tools_and_web_instructions_when_disabled():
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return sse_response([event({"choices": [{"delta": {"content": "Oke"}, "finish_reason": "stop"}]}), DONE])

    config = make_nvidia_config(enable_web_search=False)
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        text = await collect(service.stream_reply(model=config.nvidia_model, history=[], prompt="Hai"))

    assert text == "Oke"
    assert "tools" not in bodies[0]
    assert "tool_choice" not in bodies[0]
    assert "web_search" not in bodies[0]["messages"][0]["content"]


async def test_stream_reply_can_enable_nvidia_thinking():
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return sse_response([event({"choices": [{"delta": {"content": "Oke"}, "finish_reason": "stop"}]}), DONE])

    config = make_nvidia_config(nvidia_enable_thinking=True)
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        text = await collect(service.stream_reply(model=config.nvidia_model, history=[], prompt="Hai"))

    assert text == "Oke"
    assert "chat_template_kwargs" not in bodies[0]


async def test_stream_reply_runs_web_search_and_baca_url_tool_loop():
    api_calls: list[dict[str, Any]] = []
    ddg_html = """
      <a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.test%2F1" class='result-link'>Berita Satu</a></td></tr>
      <tr><td class='result-snippet'>Ringkasan berita satu.</td></tr>
      <a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnews.test%2F2" class='result-link'>Berita Dua</a></td></tr>
      <tr><td class='result-snippet'>Ringkasan berita dua.</td></tr>"""

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.startswith("https://nv.test/"):
            body = json.loads(request.content)
            api_calls.append({"url": url, "headers": request.headers, "body": body})
            if len(api_calls) == 1:
                return sse_response(
                    [
                        event(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": 0,
                                                    "id": "call_1",
                                                    "type": "function",
                                                    "function": {"name": "web_search", "arguments": '{"query":"berita'},
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        ),
                        event(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": 0,
                                                    "function": {"arguments": ' hari ini"}'},
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        ),
                        event({"choices": [{"delta": {}, "finish_reason": "tool_calls"}]}),
                        DONE,
                    ]
                )
            if len(api_calls) == 2:
                return sse_response(
                    [
                        event(
                            {
                                "choices": [
                                    {
                                        "delta": {
                                            "tool_calls": [
                                                {
                                                    "index": 0,
                                                    "id": "call_2",
                                                    "type": "function",
                                                    "function": {
                                                        "name": "baca_url",
                                                        "arguments": '{"url":"https://news.test/1"}',
                                                    },
                                                }
                                            ]
                                        }
                                    }
                                ]
                            }
                        ),
                        event({"choices": [{"delta": {}, "finish_reason": "tool_calls"}]}),
                        DONE,
                    ]
                )
            return sse_response(
                [
                    event(
                        {
                            "choices": [
                                {
                                    "delta": {"content": "Berdasarkan berita, ini jawabannya."},
                                    "finish_reason": "stop",
                                }
                            ]
                        }
                    ),
                    DONE,
                ]
            )
        if "lite.duckduckgo.com" in url:
            return httpx.Response(200, text=ddg_html, headers={"content-type": "text/html"})
        if url == "https://news.test/1":
            return httpx.Response(
                200,
                text=(
                    "<html><head><title>Berita Satu</title></head>"
                    "<body><article><p>Isi berita pertama yang lengkap.</p></article></body></html>"
                ),
                headers={"content-type": "text/html"},
            )
        return httpx.Response(404, text="not found")

    config = make_nvidia_config()
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        text = await collect(
            service.stream_reply(
                model=config.nvidia_model,
                history=[],
                prompt="Apa berita hari ini? => https://news.test/1",
            )
        )

    assert text == "Berdasarkan berita, ini jawabannya."
    assert len(api_calls) == 3

    second_messages = api_calls[1]["body"]["messages"]
    assistant = next(message for message in second_messages if message["role"] == "assistant")
    assert assistant["tool_calls"][0]["id"] == "call_1"
    assert assistant["tool_calls"][0]["function"] == {
        "name": "web_search",
        "arguments": '{"query":"berita hari ini"}',
    }
    tool_result = next(message for message in second_messages if message["role"] == "tool")
    assert tool_result["tool_call_id"] == "call_1"
    assert "Berita Satu" in tool_result["content"]
    assert "https://news.test/1" in tool_result["content"]

    third_messages = api_calls[2]["body"]["messages"]
    tool_results = [message for message in third_messages if message["role"] == "tool"]
    assert len(tool_results) == 2
    assert tool_results[1]["tool_call_id"] == "call_2"
    assert "Isi berita pertama" in tool_results[1]["content"]
    user_message = next(message for message in third_messages if message["role"] == "user")
    assert "<konten_tautan>" in user_message["content"]
    assert "Isi berita pertama" in user_message["content"]


async def test_stream_reply_sends_images_as_data_urls_and_rejects_other_attachments():
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return sse_response(
            [event({"choices": [{"delta": {"content": "Itu gambar merah."}, "finish_reason": "stop"}]}), DONE]
        )

    config = make_nvidia_config()
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        text = await collect(
            service.stream_reply(
                model=config.nvidia_model,
                history=[],
                prompt="Apa isinya?",
                attachments=[Attachment(data=b"ABC", mime_type="image/png")],
            )
        )
        assert text == "Itu gambar merah."
        content = bodies[0]["messages"][1]["content"]
        assert content[0] == {
            "type": "image_url",
            "image_url": {"url": "data:image/png;base64,QUJD"},
        }
        assert content[1] == {"type": "text", "text": "Apa isinya?"}

        def forbidden(request: httpx.Request) -> httpx.Response:
            raise AssertionError("fetch tidak boleh dipanggil")

        async with make_client(forbidden) as audio_client:
            audio_service = NvidiaService(config, audio_client)
            with pytest.raises(NvidiaError) as excinfo:
                await collect(
                    audio_service.stream_reply(
                        model=config.nvidia_model,
                        history=[],
                        prompt="Transkrip",
                        attachments=[Attachment(data=b"ABC", mime_type="audio/ogg")],
                    )
                )
    assert excinfo.value.kind == "unsupported"


async def test_stream_reply_translates_http_network_timeout_and_empty_errors():
    async def run_error(
        handler: Callable[[httpx.Request], httpx.Response],
        **overrides: Any,
    ) -> NvidiaError:
        config = make_nvidia_config(**overrides)
        async with make_client(handler) as client:
            service = NvidiaService(config, client)
            with pytest.raises(NvidiaError) as excinfo:
                await collect(service.stream_reply(model=config.nvidia_model, history=[], prompt="Hai"))
        return excinfo.value

    auth = await run_error(lambda request: json_response({"error": {"message": "Invalid API key", "code": 401}}, 401))
    assert auth.kind == "auth"
    assert isinstance(auth, GeminiError)

    rate = await run_error(
        lambda request: json_response({"error": {"message": "rate limit exceeded", "code": 429}}, 429)
    )
    assert rate.kind == "rate_limit"

    model = await run_error(
        lambda request: json_response({"detail": "Function 'x' not found for account", "title": "Not Found"}, 404)
    )
    assert model.kind == "model"

    server = await run_error(
        lambda request: json_response({"message": "content safety screening is temporarily unavailable"}, 503)
    )
    assert server.kind == "server"

    def network(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("fetch failed", request=request)

    assert (await run_error(network)).kind == "network"

    def timeout(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    assert (await run_error(timeout)).kind == "timeout"

    empty = await run_error(
        lambda request: sse_response([event({"choices": [{"delta": {}, "finish_reason": "stop"}]}), DONE])
    )
    assert empty.kind == "empty"


async def test_stream_reply_uses_shorter_timeout_before_first_chunk():
    import asyncio
    import time

    class SlowFirstStream(httpx.AsyncByteStream):
        async def __aiter__(self):
            await asyncio.sleep(0.4)
            yield (
                event({"choices": [{"delta": {"content": "Telat"}, "finish_reason": "stop"}]})
                + DONE
            ).encode()

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            stream=SlowFirstStream(),
            headers={"content-type": "text/event-stream"},
        )

    config = make_nvidia_config(
        nvidia_timeout_seconds=1.5,
        first_response_timeout_seconds=0.05,
    )
    started = time.monotonic()
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        with pytest.raises(NvidiaError) as excinfo:
            await collect(service.stream_reply(model=config.nvidia_model, history=[], prompt="Hai"))
    assert excinfo.value.kind == "timeout"
    assert time.monotonic() - started < 0.6


async def test_stream_reply_propagates_in_stream_error_event():
    def handler(request: httpx.Request) -> httpx.Response:
        return sse_response([event({"error": {"message": "model overloaded", "code": 503}}), DONE])

    config = make_nvidia_config()
    async with make_client(handler) as client:
        service = NvidiaService(config, client)
        with pytest.raises(NvidiaError) as excinfo:
            await collect(service.stream_reply(model=config.nvidia_model, history=[], prompt="Hai"))
    assert excinfo.value.kind == "server"


async def test_generate_image_is_unsupported_on_nvidia():
    service = NvidiaService(make_nvidia_config(), httpx.AsyncClient())
    try:
        with pytest.raises(GeminiImageError):
            await service.generate_image(prompt="kucing")
    finally:
        await service.aclose()


async def test_system_instruction_includes_memory_context():
    config = make_nvidia_config()
    async with make_client(lambda request: httpx.Response(500)) as client:
        service = NvidiaService(config, client)
        instruction = service.system_instruction(system_context="MEMORI: @budi suka kopi")
        assert "MEMORI: @budi suka kopi" in instruction
        assert "web_search" in instruction
        plain = service.system_instruction(system_context="")
        assert "MEMORI" not in plain
