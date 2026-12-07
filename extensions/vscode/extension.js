const axios = require('axios');
const vscode = require('vscode');

let myStatusBarItem;

const SYSTEM_PROMPT =
    'You are a code completion engine. Continue the code the user sends from exactly where it ends. ' +
    'Reply with only the code to append: no explanations, no markdown fences, and do not repeat the existing code.';

const NO_URL_MESSAGE = 'Code Xpert: server URL is not set. Click the Code Xpert status bar item and choose "Connect / Configure API".';

function createStatusBarItem() {
    if (myStatusBarItem === undefined) {
      myStatusBarItem = vscode.window.createStatusBarItem(
        vscode.StatusBarAlignment.Right,
        10
      );
      myStatusBarItem.command = "codexpert.openSettings";
      updateStatusBar();
    }
  }
  
  function showStatusBarItem() {
    myStatusBarItem.show();
  }

// Text and tooltip come from the settings only. They say nothing about whether the server is online.
function updateStatusBar() {
    const baseUrl = getBaseUrl();
    const model = getModel();

    const missing = [];
    if (!baseUrl) missing.push('server URL');
    if (!model) missing.push('model');

    if (missing.length > 0) {
        myStatusBarItem.text = '$(warning) Coder Xpert';
        myStatusBarItem.tooltip = `Code Xpert: ${missing.join(' and ')} not set. Click to configure.`;
    } else {
        myStatusBarItem.text = 'Coder Xpert';
        myStatusBarItem.tooltip = `Code Xpert\nServer: ${baseUrl}\nModel: ${model}\nClick for settings. Use "Test Connection" to check the server.`;
    }
}

function cleanUrl(text) {
    return text.trim().replace(/\/+$/, '');
}

// Server URL from settings, without trailing slashes ('' if not set)
function getBaseUrl() {
    return cleanUrl(vscode.workspace.getConfiguration().get('codexpert.serverurl', ''));
}

function getModel() {
    return vscode.workspace.getConfiguration().get('codexpert.model', '').trim();
}

// The API key is stored per server URL, so a key is never sent to a different server
function apiKeyName(baseUrl) {
    return `codexpert.apiKey:${baseUrl}`;
}

// For showInputBox: returns an error text, or undefined when the URL is fine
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

function activate(context) {    
    createStatusBarItem();
    showStatusBarItem();

    // Keeps the tooltip up to date however the settings change (wizard, Settings UI or settings.json)
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('codexpert')) updateStatusBar();
    }));

    // Status bar click: show the menu
    let disposable = vscode.commands.registerCommand('codexpert.openSettings', () => {
        const options = {
            placeHolder: 'Code Xpert',
            matchOnDetail: true,
            matchOnDescription: true
        };

        const items = [
            { label: 'Connect / Configure API', detail: 'Set the server URL, model and API key', command: 'codexpert.configure' },
            { label: 'Change Model', detail: 'Change only the model', command: 'codexpert.changeModel' },
            { label: 'Set API Key', detail: 'Save the API key for the current server (stored securely)', command: 'codexpert.setApiKey' },
            { label: 'Test Connection', detail: 'Check that the server is reachable and accepts your key', command: 'codexpert.testConnection' }
        ];

        vscode.window.showQuickPick(items, options)
            .then(selectedItem => {
                if (!selectedItem) return;
                vscode.commands.executeCommand(selectedItem.command);
            });
    });

    let disposableSetApiKey = vscode.commands.registerCommand('codexpert.setApiKey', async () => {
        const baseUrl = getBaseUrl();
        if (!baseUrl) {
            vscode.window.showErrorMessage(NO_URL_MESSAGE);
            return;
        }

        const key = await vscode.window.showInputBox({
            prompt: `API key for ${baseUrl}. To remove a saved key, run "Code Xpert: Remove API Key".`,
            password: true,
            ignoreFocusOut: true,
            validateInput: value => value.trim() ? undefined : 'Enter a key, or press Esc to cancel.'
        });
        if (key === undefined) return; // cancelled

        await context.secrets.store(apiKeyName(baseUrl), key.trim());
        vscode.window.showInformationMessage('API key saved.');
    });

    let disposableSendCode = vscode.commands.registerCommand('codexpert.sendCodeToServer', function () {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor found!');
            return;
        }

        sendCodeToServer(editor, context);
    });

    context.subscriptions.push(disposableSendCode);
    context.subscriptions.push(disposableSetApiKey);
    context.subscriptions.push(disposable);
    context.subscriptions.push(vscode.commands.registerCommand('codexpert.configure', () => configureApi(context)));
    context.subscriptions.push(vscode.commands.registerCommand('codexpert.changeModel', () => changeModel()));
    context.subscriptions.push(vscode.commands.registerCommand('codexpert.removeApiKey', () => removeApiKey(context)));
    context.subscriptions.push(vscode.commands.registerCommand('codexpert.testConnection', () => testConnection(context)));
}

// Three input boxes in a row. Nothing is saved until the last one is answered; Esc at any step would cancel everything.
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
    const keyInput = await vscode.window.showInputBox({
        title: 'Connect API (3/3): API key (optional)',
        prompt: savedKey
            ? 'Leave empty to keep the key already saved for this server.'
            : 'Leave empty if the server needs no key (for example a local Ollama).',
        password: true,
        ignoreFocusOut: true
    });
    if (keyInput === undefined) return;

    const config = vscode.workspace.getConfiguration();
    await config.update('codexpert.serverurl', baseUrl, vscode.ConfigurationTarget.Global);
    await config.update('codexpert.model', model, vscode.ConfigurationTarget.Global);
    if (keyInput.trim()) {
        await context.secrets.store(apiKeyName(baseUrl), keyInput.trim());
    }

    vscode.window.showInformationMessage(`Saved: ${baseUrl} (model ${model}). Use "Test Connection" to check it.`);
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
    vscode.window.showInformationMessage(`Model changed to ${model.trim()}`);
}

async function removeApiKey(context) {
    const baseUrl = getBaseUrl();
    if (!baseUrl) {
        vscode.window.showErrorMessage(NO_URL_MESSAGE);
        return;
    }

    const savedKey = await context.secrets.get(apiKeyName(baseUrl));
    if (!savedKey) {
        vscode.window.showInformationMessage(`No API key is saved for ${baseUrl}.`);
        return;
    }

    await context.secrets.delete(apiKeyName(baseUrl));
    vscode.window.showInformationMessage('API key removed.');
}

// GET <base URL>/models with the saved key. Any HTTP answer proves the server is reachable;
// a 200 with a model list is the best "it works" signal we can get without generating anything.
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
        headers['Authorization'] = `Bearer ${apiKey}`;
    }

    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'Testing connection...',
        cancellable: false
    }, async () => {
        try {
            const response = await axios.get(`${baseUrl}/models`, { headers: headers });

            const models = response.data?.data;
            if (!Array.isArray(models)) {
                vscode.window.showWarningMessage(`${baseUrl} answered, but the reply to /models doesn't look like an OpenAI-style model list. Is the URL right?`);
                return;
            }

            const keyNote = apiKey ? 'The API key was sent and not rejected.' : 'No API key is configured.';
            if (model && models.length > 0 && !models.some(m => m.id === model)) {
                vscode.window.showWarningMessage(`Connected to ${baseUrl}, but model "${model}" is not in its model list (it may still work). ${keyNote}`);
            } else {
                vscode.window.showInformationMessage(`Connected to ${baseUrl} (${models.length} models listed). ${keyNote}`);
            }
        } catch (error) {
            if (!error.response) {
                // No HTTP answer at all: wrong host or port, server is down, DNS problem(yeah like always!)...
                vscode.window.showErrorMessage(`Could not reach ${baseUrl}: ${error.message}`);
                return;
            }

            const status = error.response.status;
            if (status === 401 || status === 403) {
                vscode.window.showErrorMessage(`Authentication failed (HTTP ${status}). ${apiKey ? 'Check the API key with "Set API Key".' : 'No API key is configured; use "Set API Key".'}`);
            } else if (status === 404 || status === 405 || status === 501) {
                vscode.window.showWarningMessage(`A server answered at ${baseUrl}, but /models returned HTTP ${status}. It may not support that endpoint, or the URL may be wrong. The key and model could not be checked; try the "Code" command.`);
            } else {
                // Some servers repeat the key in their error text, so hide it in here
                let detail = String(error.response.data?.error?.message ?? '');
                if (apiKey) detail = detail.split(apiKey).join('***');
                vscode.window.showErrorMessage(`Server responded with HTTP ${status}. ${detail}`);
            }
        }
    });
}

// Models often wrap their answer in ```lang ... ``` even when told not to
function removeCodeFences(text) {
    return text.replace(/^```[\w-]*\n/, '').replace(/\n?```\s*$/, '');
}

async function sendCodeToServer(editor, context) {
    // Remember what we are sending and where the answer belongs, before anything async happens
    const document = editor.document;
    const startVersion = document.version;
    const code = document.getText();
    const insertPosition = document.positionAt(code.length);

    const baseUrl = getBaseUrl();
    const model = getModel();

    if (!baseUrl) {
        vscode.window.showErrorMessage(NO_URL_MESSAGE);
        return;
    }
    if (!model) {
        vscode.window.showErrorMessage('Code Xpert: model is not set. Click the Code Xpert status bar item and choose "Change Model".');
        return;
    }

    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: 'Let me think...',
        cancellable: false
    }, async (progress, token) => {
        try {
            const headers = {
                'Content-Type': 'application/json',
            };
            // The key is optional (local servers like Ollama don't need one)
            const apiKey = await context.secrets.get(apiKeyName(baseUrl));
            if (apiKey) {
                headers['Authorization'] = `Bearer ${apiKey}`;
            }

            const requestData = {
                model: model,
                messages: [
                    { role: 'system', content: SYSTEM_PROMPT },
                    { role: 'user', content: code }
                ],
                temperature: 0.2,
                max_tokens: 256,
                enable_thinking: false
            };
            const response = await axios.post(`${baseUrl}/chat/completions`, requestData, {
                headers: headers
            });

            const content = removeCodeFences(response.data.choices[0].message.content);

            // The user may have closed the file or typed in it while we waited.
            // In that case the insert position is no longer trustworthy, so drop the answer.
            const fileName = vscode.workspace.asRelativePath(document.uri);
            if (document.isClosed) {
                vscode.window.showWarningMessage(`Code Xpert: ${fileName} was closed while waiting, so the response was discarded.`);
                return;
            }
            if (document.version !== startVersion) {
                vscode.window.showWarningMessage(`Code Xpert: ${fileName} was changed while waiting, so the response was discarded instead of being inserted in the wrong place.`);
                return;
            }

            // Edit the original document by its URI, whichever editor is active now
            const edit = new vscode.WorkspaceEdit();
            edit.insert(document.uri, insertPosition, content);
            const applied = await vscode.workspace.applyEdit(edit);
            if (applied) {
            vscode.window.showInformationMessage('I wrote the code!');
            } else {
                vscode.window.showErrorMessage(`Code Xpert: could not insert the response into ${fileName}.`);
            }
        } catch (error) {
            // OpenAI-style servers put the useful message in response.data.error.message
            const detail = error.response?.data?.error?.message || error.message;
            vscode.window.showErrorMessage('Error : ' + detail);
        }
    });
}

function deactivate() {}

module.exports = {
    activate,
    deactivate
};