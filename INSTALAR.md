# Claude Hub: a ilha do Claude no seu PC

## O que você precisa
- Windows 10 ou 11 (macOS e Linux: experimental, ainda não testado)
- Node.js (versão LTS): https://nodejs.org
- Claude Code instalado e funcionando (precisa de um plano do Claude ou chave de API)

## Instalar
1. No GitHub, clique em **Code → Download ZIP** e descompacte num lugar fixo (ex.: C:\ClaudeHub). Não mova depois.
2. Abra o terminal (PowerShell) dentro da pasta.
3. Rode: `npm install` (baixa o Electron, pode demorar uns minutos)
4. Rode: `npm run install-hub`
5. No Windows, abra "Claude Hub" no menu Iniciar. Nos outros sistemas, `npm start`.

## O que a instalação muda
- Adiciona ganchos no `~/.claude/settings.json` (faz uma cópia em `settings.json.claudehub-backup`).
- No Windows, cria um atalho no menu Iniciar. O app liga junto com o sistema (dá para desligar nos ajustes).
- Nada seu sai do computador, menos a previsão do tempo (Open-Meteo, pode desligar) e, se você ligar, os avisos no iPhone pelo app PushWard.

## Remover
`npm run uninstall-hub` e apague a pasta.

## iPhone (opcional)
A ilha do iPhone depende do app PushWard (iOS 26 ou mais novo). O plano grátis tem limite de atualizações.

Mais detalhes no LEIA-ME.md. Projeto pessoal, sem ligação com a Anthropic ou a Apple.
