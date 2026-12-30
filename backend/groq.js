const GROQ_API_KEY = (process.env.GROQ_API_KEY || '').trim();
const GROQ_BASE = 'https://api.groq.com/openai/v1';
// llama-3.1-8b-instant retired on free/dev (Aug 2026). Official replacement: openai/gpt-oss-20b
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

function getGroqModel() {
  return (process.env.GROQ_MODEL || GROQ_MODEL).trim();
}

async function groqRequest(body, timeoutMs = 20000) {
  if (!GROQ_API_KEY) {
    throw new Error('GROQ_API_KEY is not set in environment. Get a free key at https://console.groq.com');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Groq API error ${res.status}: ${errText.slice(0, 240)}`);
    }
    return res.json();
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Groq API request timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function llmChat(systemPrompt, userMessage, maxTokens = 300) {
  const data = await groqRequest({
    model: getGroqModel(),
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ],
    max_completion_tokens: maxTokens + 512,
    temperature: 0.4,
    reasoning_effort: 'low',
  });
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error('Empty response from Groq');
  return content;
}

async function llmChatWithTools({ messages, tools, maxTokens = 500, timeoutMs = 20000 }) {
  const data = await groqRequest({
    model: getGroqModel(),
    messages,
    tools,
    tool_choice: 'auto',
    max_completion_tokens: maxTokens + 512,
    temperature: 0.2,
    reasoning_effort: 'low',
  }, timeoutMs);
  const message = data.choices?.[0]?.message;
  if (!message) throw new Error('Empty response from Groq');
  return {
    message,
    finishReason: data.choices?.[0]?.finish_reason || '',
  };
}

const KNOWN_WORDS = ['TIME', 'HOME', 'PERSON', 'YOU'];

module.exports = { llmChat, llmChatWithTools, KNOWN_WORDS, getGroqModel };
