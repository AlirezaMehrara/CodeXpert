const axios = require('axios');
const vscode = require('vscode');
const config = require('./config');

const SYSTEM_PROMPT =
    'You are a code completion engine. The user message contains code with a <CURSOR> marker. ' +
    'Reply with only the code that should be inserted at <CURSOR>: no explanations, no markdown fences, ' +
    'and do not repeat the code that is already before or after the marker.';

const MAX_PREFIX_CHARS = 6000;
const MAX_SUFFIX_CHARS = 2000;
const TYPING_DELAY_MS = 600;
// never send these files to the API
const SENSITIVE_FILE = /([\\/](\.env[^\\/]*|\.npmrc|\.netrc|id_rsa|id_ed25519)|\.(env|pem|key))$/i;

let extensionContext;
let onBusyChange;
let currentRequest;
let lastResult;
let manualRequestTime = 0;

// models like to wrap the answer in ``` even when told not to
function removeCodeFences(text) {
    return text.replace(/^```[\w-]*\n/, '').replace(/\n?```\s*$/, '');
}

async function fetchCompletion(languageId, prefix, suffix, baseUrl, model, token) {
    if (currentRequest) currentRequest.abort();
    const controller = new AbortController();
    currentRequest = controller;
    onBusyChange(true);
    const cancelListener = token.onCancellationRequested(() => controller.abort());

    try {
        const headers = { 'Content-Type': 'application/json' };
        const apiKey = await extensionContext.secrets.get(config.apiKeyName(baseUrl));
        if (apiKey) {
            headers['Authorization'] = 'Bearer ' + apiKey;
        }

        const body = {
            model: model,
            messages: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: 'Language: ' + languageId + '\n\n' + prefix + '<CURSOR>' + suffix }
            ],
            temperature: 0.2,
            max_tokens: 256,
            enable_thinking: false
        };
        const res = await axios.post(baseUrl + '/chat/completions', body, {
            headers: headers,
            signal: controller.signal,
            timeout: 30000 //30sec
        });

        return removeCodeFences(res.data.choices[0].message.content).trimEnd();
    } finally {
        cancelListener.dispose();
        if (currentRequest === controller) {
            currentRequest = undefined;
            onBusyChange(false);
        }
    }
}

async function provideInlineCompletionItems(document, position, inlineContext, token) {
    if (SENSITIVE_FILE.test(document.fileName)) return undefined;

    // vscode doesn't always report our own trigger as Invoke, so also look at when the command ran
    const isManual = inlineContext.triggerKind === vscode.InlineCompletionTriggerKind.Invoke
        || Date.now() - manualRequestTime < 3000;

    const autoOn = vscode.workspace.getConfiguration().get('codexpert.automaticCompletions', true);
    if (!isManual && !autoOn) return undefined;
    if (inlineContext.selectedCompletionInfo) return undefined;

    const baseUrl = config.getBaseUrl();
    const model = config.getModel();
    if (!baseUrl || !model) {
        if (isManual) {
            vscode.window.showErrorMessage(!baseUrl ? config.NO_URL_MESSAGE : config.NO_MODEL_MESSAGE);
        }
        return undefined;
    }

    if (!isManual) {
        await new Promise(resolve => setTimeout(resolve, TYPING_DELAY_MS));
        if (token.isCancellationRequested) return undefined;
    }

    const offset = document.offsetAt(position);
    const key = baseUrl + '|' + model + '|' + document.uri + '|' + document.version + '|' + offset;

    let text = '';
    if (lastResult && lastResult.key === key) {
        text = lastResult.text;
    } else {
        const prefixStart = document.positionAt(Math.max(0, offset - MAX_PREFIX_CHARS));
        const suffixEnd = document.positionAt(offset + MAX_SUFFIX_CHARS);
        const prefix = document.getText(new vscode.Range(prefixStart, position));
        const suffix = document.getText(new vscode.Range(position, suffixEnd));

        try {
            text = await fetchCompletion(document.languageId, prefix, suffix, baseUrl, model, token);
        } catch (error) {
            if (axios.isCancel(error)) return undefined;
            if (isManual) {
                const detail = error.response?.data?.error?.message || error.message;
                vscode.window.showErrorMessage('Code Xpert: ' + detail);
            }
            return undefined;
        }
    }

    if (token.isCancellationRequested) return undefined;
    if (text.trim() === '') {
        if (isManual) vscode.window.setStatusBarMessage('Code Xpert: no suggestion', 3000);
        return undefined;
    }

    lastResult = { key: key, text: text };
    return [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
}

async function triggerManually() {
    manualRequestTime = Date.now();
    try {
        await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger');
    } catch (error) {
        vscode.window.showErrorMessage('Code Xpert: could not trigger inline suggestions: ' + error.message);
    }
}

function register(context, busyCallback) {
    extensionContext = context;
    onBusyChange = busyCallback;
    context.subscriptions.push(vscode.languages.registerInlineCompletionItemProvider(
        [{ scheme: 'file' }, { scheme: 'untitled' }],
        { provideInlineCompletionItems }
    ));
}

module.exports = {
    register,
    triggerManually
};