const vscode = require('vscode');
const config = require('./config');
const completion = require('./completion');

let myStatusBarItem;
let isBusy = false;

function updateStatusBar() {
    const baseUrl = config.getBaseUrl();
    const model = config.getModel();

    const missing = [];
    if (!baseUrl) missing.push('server URL');
    if (!model) missing.push('model');

    if (missing.length > 0) {
        myStatusBarItem.text = '$(warning) Coder Xpert';
        myStatusBarItem.tooltip = 'Code Xpert: ' + missing.join(' and ') + ' not set. Click to configure.';
    } else if (isBusy) {
        myStatusBarItem.text = '$(x~spin) Coder Xpert';
        myStatusBarItem.tooltip = 'Code Xpert: waiting for the model...';
    } else {
        myStatusBarItem.text = 'Coder Xpert';
        myStatusBarItem.tooltip = 'Code Xpert\nServer: ' + baseUrl + '\nModel: ' + model + '\nClick for settings. Use "Test Connection" to check the server.';
    }
}

function setBusy(value) {
    isBusy = value;
    updateStatusBar();
}

function showMenu() {
    const items = [
        { label: 'Connect / Configure API', detail: 'Set the server URL, model and API key', command: 'codexpert.configure' },
        { label: 'Change Model', detail: 'Change only the model', command: 'codexpert.changeModel' },
        { label: 'Set API Key', detail: 'Save the API key for the current server (stored securely)', command: 'codexpert.setApiKey' },
        { label: 'Test Connection', detail: 'Check that the server is reachable and accepts your key', command: 'codexpert.testConnection' }
    ];

    vscode.window.showQuickPick(items, { placeHolder: 'Code Xpert' }).then(selectedItem => {
        if (selectedItem) vscode.commands.executeCommand(selectedItem.command);
    });
}

function triggerCompletion() {
    if (!vscode.window.activeTextEditor) {
        vscode.window.showErrorMessage('No active editor found!');
        return;
    }
    completion.triggerManually();
}

function activate(context) {
    myStatusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 10);
    myStatusBarItem.command = 'codexpert.openSettings';
    updateStatusBar();
    myStatusBarItem.show();
    context.subscriptions.push(myStatusBarItem);

    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration(event => {
        if (event.affectsConfiguration('codexpert')) updateStatusBar();
    }));

    const commands = {
        'codexpert.openSettings': showMenu,
        'codexpert.sendCodeToServer': triggerCompletion,
        'codexpert.configure': () => config.configureApi(context),
        'codexpert.changeModel': () => config.changeModel(),
        'codexpert.setApiKey': () => config.setApiKey(context),
        'codexpert.removeApiKey': () => config.removeApiKey(context),
        'codexpert.testConnection': () => config.testConnection(context)
    };
    for (const [id, handler] of Object.entries(commands)) {
        context.subscriptions.push(vscode.commands.registerCommand(id, handler));
    }

    completion.register(context, setBusy);
}

function deactivate() {}

module.exports = {
    activate,
    deactivate
};