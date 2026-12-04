# Instalar o Claude Hub (instruções para o Claude Code)

Quando a pessoa pedir para instalar, fale em português simples e siga esta ordem. Antes de instalar qualquer programa ou mudar configurações, diga o que vai fazer e espere o ok.

1. Node.js: rode `node -v`. Se faltar, peça o ok e instale a versão LTS (Windows: `winget install OpenJS.NodeJS.LTS`; outros sistemas: pelo site https://nodejs.org). Depois de instalar, pode ser preciso abrir um terminal novo.
2. Pasta fixa: o app não pode ser movido depois. Use `~/ClaudeHub`. Se a pasta já existir, não apague nada: pergunte o que fazer.
3. Baixar: `git clone https://github.com/felipemelo-ia/claude-hub ~/ClaudeHub`. Sem git, baixe https://github.com/felipemelo-ia/claude-hub/archive/refs/heads/main.zip e descompacte nessa pasta.
4. Dentro da pasta: `npm install` (baixa o Electron, demora alguns minutos).
5. Explique que o próximo passo adiciona ganchos no `~/.claude/settings.json` (com backup) e cria o atalho no menu Iniciar. Com o ok: `npm run install-hub`.
6. Abra o app: no Windows, pelo atalho "Claude Hub" no menu Iniciar; nos outros sistemas, `npm start` (experimental, ainda não testado).

Remover: `npm run uninstall-hub` e apagar a pasta.
