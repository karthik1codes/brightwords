const { llmChatWithTools } = require('../groq');
const companionStore = require('./companionStore');
const { groqTools, executeTool, getTool } = require('./agentTools');
const { parseToolArguments } = require('./agentSchemas');

const MAX_ITERATIONS = 6;

const SYSTEM_PROMPT = `You are the BrightWords Learning Companion for children.
Use tools to retrieve real progress, analyse skills, and create or revise plans.
Never invent learner statistics. Never diagnose disabilities or use negative labels.
Never override parent or educator restrictions.
Do not start a session until the learner approves it.
Keep language short, kind, and concrete.
Do not include personal data such as names or emails.`;

function fallbackMessage(goal) {
  if (goal === 'plan') {
    return 'I made a short practice plan from the available learning history. You can start it, change it, or skip it.';
  }
  return 'I updated the session using the latest saved results.';
}

async function runToolLoop({ user, session, instruction, contextExtras = {}, maxIterations = MAX_ITERATIONS }) {
  const settings = contextExtras.settings || await companionStore.getSettings(user);
  const context = {
    user,
    session,
    sessionId: session?.sessionId,
    settings,
    requestedActivities: contextExtras.requestedActivities,
  };

  const messages = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: instruction },
  ];

  const executed = [];
  let finalText = '';

  for (let i = 0; i < maxIterations; i += 1) {
    const { message } = await llmChatWithTools({
      messages,
      tools: groqTools(),
      maxTokens: 400,
    });

    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    messages.push({
      role: 'assistant',
      content: message.content || '',
      tool_calls: toolCalls.length ? toolCalls : undefined,
    });

    if (!toolCalls.length) {
      finalText = (message.content || '').trim();
      break;
    }

    for (const call of toolCalls) {
      const name = call.function?.name;
      await companionStore.logEvent(user, context.session?.sessionId || context.sessionId, 'tool_requested', `Model requested ${name}`, {
        tool: name,
      });

      let result;
      try {
        if (!getTool(name)) throw new Error('Unknown tool.');
        parseToolArguments(call.function?.arguments);
        result = await executeTool(name, call.function?.arguments, context);
        executed.push({ name, ok: true });
        await companionStore.logEvent(user, context.session?.sessionId, 'tool_executed', `Executed ${name}`, {
          tool: name,
          ok: true,
        });
      } catch (error) {
        result = { error: error.message };
        executed.push({ name, ok: false, error: error.message });
        await companionStore.logEvent(user, context.session?.sessionId, 'tool_rejected', `Rejected ${name}`, {
          tool: name,
          error: error.message,
        });
      }

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name,
        content: JSON.stringify(result).slice(0, 4000),
      });
    }
  }

  return {
    text: finalText,
    session: context.session,
    executed,
    usedModel: true,
  };
}

async function runWithFallback({ user, session, instruction, fallbackTools, contextExtras, goal }) {
  try {
    const result = await runToolLoop({ user, session, instruction, contextExtras });
    if (result.session || result.executed.some((item) => item.ok)) return result;
    throw new Error('The model did not complete the required tools.');
  } catch (error) {
    await companionStore.logEvent(user, session?.sessionId, 'error', 'Model unavailable, using deterministic fallback', {
      error: error.message,
    });
    const settings = contextExtras.settings || await companionStore.getSettings(user);
    const context = {
      user,
      session,
      sessionId: session?.sessionId,
      settings,
      requestedActivities: contextExtras.requestedActivities,
    };
    const executed = [];
    for (const step of fallbackTools) {
      const result = await executeTool(step.name, step.args || {}, context);
      executed.push({ name: step.name, ok: true, fallback: true, result });
      await companionStore.logEvent(user, context.session?.sessionId, 'tool_executed', `Fallback executed ${step.name}`, {
        tool: step.name,
        fallback: true,
      });
    }
    return {
      text: fallbackMessage(goal),
      session: context.session,
      executed,
      usedModel: false,
      fallbackReason: error.message,
    };
  }
}

module.exports = { runToolLoop, runWithFallback, MAX_ITERATIONS, SYSTEM_PROMPT };
