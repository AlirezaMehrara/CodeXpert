const axios = require('axios');
const vscode = require('vscode');

const NO_URL_MESSAGE = 'Code Xpert: server URL is not set. Click the Code Xpert status bar item and choose "Connect / Configure API".';
const NO_MODEL_MESSAGE = 'Code Xpert: model is not set. Click the Code Xpert status bar item and choose "Change Model".';

function cleanUrl(text) {
    return text.trim().replace(/\/+$/, '');
}

function getBaseUrl() {
    return cleanUrl(vscode.workspace.getConfiguration().get('codexpert.serverurl', ''));
}

function getModel() {
    return vscode.workspace.getConfiguration().get('codexpert.model', '').trim();
}

// one key per server url so a key never goes to another server
function apiKeyName(baseUrl) {
    return 'codexpert.apiKey:' + baseUrl;
}

function checkBaseUrl(value) {
    let url;
    try {
        url = new URL(value.trim());
    } catch {
        return 'Enter a full URL, e.g. http://localhost:11434/v1';
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return 'The URL must start with http:// or https://';
    }
    if (!url.pathname.replace(/\/+$/, '').endsWith('/v1')) {
        return 'The URL must end with /v1 (not /v1/chat/completions)';
    }
    return undefined;
}

async function configureApi(context) {
    const urlInput = await vscode.window.showInputBox({
        title: 'Connect API (1/3): server URL',
        prompt: 'Base URL of an OpenAI-compatible API. It must end with /v1.',
        placeHolder: 'http://localhost:11434/v1',
        value: getBaseUrl(),
        ignoreFocusOut: true,
        validateInput: checkBaseUrl
    });
    if (urlInput === undefined) return;
    const baseUrl = cleanUrl(urlInput);

    const modelInput = await vscode.window.showInputBox({
        title: 'Connect API (2/3): model',
        prompt: 'Model ID to send to the API',
        value: getModel(),
        ignoreFocusOut: true,
        validateInput: value => value.trim() ? undefined : 'The model ID cannot be empty.'
    });
    if (modelInput === undefined) return;
    const model = modelInput.trim();

    const savedKey = await context.secrets.get(apiKeyName(baseUrl));
    let keyPrompt = 'Leave empty if the server needs no key (for example a local Ollama).';
    if (savedKey) {
        keyPrompt = 'Leave empty to keep the key already saved for this server.';
    }
    const keyInput = await vscode.window.showInputBox({
        title: 'Connect API (3/3): API key (optional)',
        prompt: keyPrompt,
        password: true,
        ignoreFocusOut: true
    });
    if (keyInput === undefined) return;

    // nothing is saved before this point, so Esc anywhere cancels everything
    const settings = vscode.workspace.getConfiguration();
    await settings.update('codexpert.serverurl', baseUrl, vscode.ConfigurationTarget.Global);
    await settings.update('codexpert.model', model, vscode.ConfigurationTarget.Global);
    if (keyInput.trim()) {
        await context.secrets.store(apiKeyName(baseUrl), keyInput.trim());
    }

    vscode.window.showInformationMessage('Saved: ' + baseUrl + ' (model ' + model + '). Use "Test Connection" to check it.');
}

async function changeModel() {
    const model = await vscode.window.showInputBox({
        title: 'Change Model',
        prompt: 'Model ID to send to the API',
        value: getModel(),
        ignoreFocusOut: true,
        validateInput: value => value.trim() ? undefined : 'The model ID cannot be empty.'
    });
    if (model === undefined) return;

    await vscode.workspace.getConfiguration().update('codexpert.model', model.trim(), vscode.ConfigurationTarget.Global);
    vscode.window.showInformationMessage('Model changed to ' + model.trim());
}

async function setApiKey(context) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
        vscode.window.showErrorMessage(NO_URL_MESSAGE);
        return;
    }

    const key = await vscode.window.showInputBox({
        prompt: 'API key for ' + baseUrl + '. To remove a saved key, run "Code Xpert: Remove API Key".',
        password: true,
        ignoreFocusOut: true,
        validateInput: value => value.trim() ? undefined : 'Enter a key, or press Esc to cancel.'
    });
    if (key === undefined) return;

    await context.secrets.store(apiKeyName(baseUrl), key.trim());
    vscode.window.showInformationMessage('API key saved.');
}

async function removeApiKey(context) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
        vscode.window.showErrorMessage(NO_URL_MESSAGE);
        return;
    }

    const savedKey = await context.secrets.get(apiKeyName(baseUrl));
    if (!savedKey) {
        vscode.window.showInformationMessage('No API key is saved for ' + baseUrl + '.');
        return;
    }

    await context.secrets.delete(apiKeyName(baseUrl));
    vscode.window.showInformationMessage('API key removed.');
}

async function testConnection(context) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
        vscode.window.showErrorMessage(NO_URL_MESSAGE);
        return;
    }
    const model = getModel();
    const apiKey = await context.secrets.get(apiKeyName(baseUrl));
    const headers = {};
    if (apiKey) {
        headers['Authorization'] = 'Bearer ' + apiKey;
    }

    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'Testing connection...',
        cancellable: false
    }, async () => {
        try {
            const res = await axios.get(baseUrl + '/models', { headers: headers, timeout: 10000 });

            const models = res.data?.data;
            if (!Array.isArray(models)) {
                vscode.window.showWarningMessage(baseUrl + " answered, but the reply to /models doesn't look like an OpenAI-style model list. Is the URL right?");
                return;
            }

            let keyNote = 'No API key is configured.';
            if (apiKey) {
                keyNote = 'The API key was sent and not rejected.';
            }
            if (model && models.length > 0 && !models.some(m => m.id === model)) {
                vscode.window.showWarningMessage('Connected to ' + baseUrl + ', but model "' + model + '" is not in its model list (it may still work). ' + keyNote);
            } else {
                vscode.window.showInformationMessage('Connected to ' + baseUrl + ' (' + models.length + ' models listed). ' + keyNote);
            }
        } catch (error) {
            // never print the error object itself, it has the headers (and the key) in it
            if (!error.response) {
                vscode.window.showErrorMessage('Could not reach ' + baseUrl + ': ' + error.message);
                return;
            }

            const status = error.response.status;
            if (status === 401 || status === 403) {
                let hint = 'No API key is configured; use "Set API Key".';
                if (apiKey) {
                    hint = 'Check the API key with "Set API Key".';
                }
                vscode.window.showErrorMessage('Authentication failed (HTTP ' + status + '). ' + hint);
            } else if (status === 404 || status === 405 || status === 501) {
                vscode.window.showWarningMessage('A server answered at ' + baseUrl + ', but /models returned HTTP ' + status + '. It may not support that endpoint, or the URL may be wrong. The key and model could not be checked; try the "Code" command.');
            } else {
                let detail = String(error.response.data?.error?.message ?? '');
                if (apiKey) {
                    detail = detail.split(apiKey).join('***');
                }
                vscode.window.showErrorMessage('Server responded with HTTP ' + status + '. ' + detail);
            }
        }
    });
}

module.exports = {
    NO_URL_MESSAGE,
    NO_MODEL_MESSAGE,
    getBaseUrl,
    getModel,
    apiKeyName,
    configureApi,
    changeModel,
    setApiKey,
    removeApiKey,
    testConnection
};