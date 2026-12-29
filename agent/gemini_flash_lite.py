"""Gemini 3.5 Flash-Lite adapter for the workbench's AgentScope 2.0.5 runtime."""
from datetime import datetime

from agentscope.message import ToolCallBlock
from agentscope.model import GeminiChatModel
from google import genai


class GeminiFlashLiteChatModel(GeminiChatModel):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._gemini_calls = {}

    async def _call_api(self, model_name, messages, tools=None, tool_choice=None, **config_kwargs):
        contents = await self.formatter.format(messages)
        for message in contents:
            for part in message['parts']:
                function = part.get('function_call') or part.get('function_response')
                if not function or function.get('id') not in self._gemini_calls:
                    continue
                call_id, signature = self._gemini_calls[function.pop('id')]
                if call_id:
                    function['id'] = call_id
                if signature and 'function_call' in part:
                    part['thought_signature'] = signature
        config = dict(config_kwargs)
        if self.parameters.max_tokens is not None:
            config['max_output_tokens'] = self.parameters.max_tokens
        # Gemini 3.5 Flash-Lite rejects the thinking_budget parameter used by the SDK adapter.
        config['thinking_config'] = {'thinking_level': 'MINIMAL', 'include_thoughts': False}
        formatted_tools, choice = self._format_tools(tools, tool_choice)
        if formatted_tools is not None:
            # Structured outputs use dynamic maps for extracted attributes and edits.
            structured_schema = next((tool['function']['parameters'] for tool in tools
                                      if tool.get('function', {}).get('name') == 'GenerateStructuredOutput'), None)
            for group in formatted_tools:
                for declaration in group['function_declarations']:
                    if declaration['name'] == 'GenerateStructuredOutput' and structured_schema:
                        declaration.pop('parameters', None)
                        declaration['parameters_json_schema'] = structured_schema
            config['tools'] = formatted_tools
        if choice is not None:
            config['tool_config'] = choice
        client = genai.Client(api_key=self.credential.api_key.get_secret_value(), **self.client_kwargs)
        started = datetime.now()
        if self.stream:
            response = await client.aio.models.generate_content_stream(model=model_name, contents=contents, config=config)
            return self._parse_stream_response(started, response, client)
        async with client.aio as async_client:
            response = await async_client.models.generate_content(model=model_name, contents=contents, config=config)
        result = self._parse_completion_response(started, response)
        if response.candidates and response.candidates[0].content:
            parts = response.candidates[0].content.parts or []
            provider_calls = (part for part in parts if part.function_call)
            agent_calls = (block for block in result.content if isinstance(block, ToolCallBlock))
            for block, part in zip(agent_calls, provider_calls):
                self._gemini_calls[block.id] = (part.function_call.id, part.thought_signature)
        return result
