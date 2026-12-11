# CodeXpert

<p align="center">
  <img src="https://github.com/SudoACoder/CodeXpert/assets/58640233/127b2ad3-f325-41d7-95d0-ea2dc446b9ec" alt="banner"/>
  <h1 align="center">A lightweight AI coding assistant for VS Code.</h1>
</p>

Connect your editor to local or hosted OpenAI-compatible models and get code suggestions directly in your editor.

### Installation

Find **CodeXpert** in the VS Code Extensions Marketplace:

- Search `CodeXpert` in the Extensions panel.
- Or [install CodeXpert directly from the Marketplace](https://marketplace.visualstudio.com/items?itemName=codexpert.codexpert).

### Features
- Inline code completion.
- Automatic and manual suggestions.
- OpenAI-compatible API support.
- Local and hosted model support.
- Secure API key storage.

### Setup
1. Install the extension.
2. Select **Connect / Configure API** from the status bar.
3. Enter your API URL and model.
4. Test your connection and start coding.

### Development
```bash
cd extensions/vscode
npm install
npm run lint
```

Press `F5` in VS Code to launch the extension development host.

### Privacy
Code context is sent to your configured API endpoint when requesting completions. You choose the provider and endpoint.

### License
Apache 2.0.

---

README written with assistance from [ChatGPT](https://chatgpt.com/).
