# Claude Hub

Ilha flutuante no topo da tela (estilo Dynamic Island) que acompanha o PC e o Claude Code, com página para o celular. Tudo roda no seu PC; o único acesso à internet é a previsão do tempo (Open-Meteo, sem conta), que pode ser desligada.

## Como usar
- **Abre sozinho**: o hub inicia com o Windows (escondido) e a ilha aparece quando o Claude abre. Se ele estiver fechado, abrir uma sessão do Claude abre o hub (pelo atalho do menu Iniciar → "Claude Hub").
- **No celular, junto com o Claude**: com *Status ao vivo* ligado (card Ilha do iPhone), o cartão aparece sozinho na ilha do iPhone quando o Claude abre no PC e some quando ele fecha. A página do celular é um site e não abre sozinha: deixe-a salva na tela inicial; ao abrir, ela reconecta na hora.
- **Mover**: arraste a ilha para onde quiser (ela lembra o lugar). Perto do topo no meio, ela gruda de volta; também há "Voltar ao topo" nos ajustes e na bandeja.
- **Minimizar**: botão **−** na ilha aberta, botão direito na ilha fechada, bandeja ou **Ctrl+Alt+I**. Vira uma pílula pequena que não abre sozinha; clique para voltar. Pedidos de permissão continuam abrindo.
- **Abrir ao passar o mouse**: só abre se o mouse parar em cima (meio segundo); dá para desligar nos ajustes.
- **Ilha**: pare o mouse para ver CPU, RAM, GPU, rede e o uso do Claude; clique para abrir as abas Sistema, Claude, Uso e Widgets.
- **Ilha no PC: sobre tudo ou só na área de trabalho** (ícone da bandeja, Ajustes da ilha ou Ajustes no celular):
  - *Sobre todas as janelas* (padrão): fica por cima de qualquer programa.
  - *Só na área de trabalho*: aparece quando a área de trabalho está na frente e some quando você clica em um programa. Pedido de permissão esperando e "Mostrar a ilha agora" (bandeja) aparecem mesmo assim.
- **Celular**: na ilha aberta, toque no ícone do celular e aponte a câmera para o QR code (mesmo Wi-Fi). Salve a página na tela inicial e deixe aberta para receber os pedidos.
- **Pedidos de permissão do Claude** (aba Claude ou Ajustes no celular):
  - *Automático* (padrão): se você ficar 2 min sem mexer no PC, o pedido vai para a ilha e para o celular, com Permitir/Negar. Perto do PC, o Claude pergunta normalmente e a ilha só avisa.
  - *Sempre aqui*: todo pedido vai para a ilha e o celular.
  - *Só avisar*: só notifica.
  - "Responder no Claude" devolve a pergunta para a janela do Claude. Sem resposta em ~9 min, ela volta sozinha para o Claude.
- **Uso**: estimado a partir das conversas salvas no PC (comparado com sua janela de 5 h mais pesada do mês). Usando o Claude Code no terminal, aparece o limite real (5 h e semanal).

## Vídeo pronto e prévias
- O hub vigia a pasta `Vídeos\ClaudeHub` (e subpastas). Quando um vídeo ou capa novo termina de ser gravado, aparece "Vídeo pronto" na ilha do PC, na página do celular e, se você estiver longe e com o PushWard ligado, no iPhone e no Apple Watch.
- Na página do celular, o card **Prévias prontas** mostra miniatura, tamanho e duração. Toque para assistir ali mesmo ou para baixar no celular (só no mesmo Wi-Fi do PC; fora de casa, use a conversa do Claude ou o OneDrive).
- Outras pastas podem ser vigiadas em `exports.folders` no `config.json`.

## Ilha do iPhone (PushWard)
O iPhone só mostra a ilha dinâmica para apps instalados, então usamos o app **PushWard** (App Store, iOS 26+).
1. Instale o PushWard, entre com a Apple e permita notificações e Atividades ao Vivo.
2. No app, copie a chave em Ajustes → Integration Key (começa com `hlk_`).
3. Na página do Claude Hub no celular, card **Ilha do iPhone**: cole a chave, Salvar, Testar no iPhone.
- Pedidos de permissão viram um cartão com **Permitir / Negar** na ilha e na tela de bloqueio; a resposta volta sozinha para o PC (funciona até no 4G).
- Avisos ("Claude terminou", "esperando você") só quando você está longe do PC.
- *Status ao vivo com o Claude*: o cartão (estado do Claude, CPU, RAM, uso 5 h) abre quando o Claude abre e fecha 1 min depois que ele fecha.
  - **Econômico** (padrão, plano grátis de 250 atualizações/mês): no meio da sessão, o cartão só muda quando o estado do Claude muda, no máximo a cada 30 min, e mostra a hora da última atualização. Usa até 150 atualizações no mês, espalhadas pelos dias, e guarda o resto para os cartões de Permitir / Negar. No teto, ele para até o mês virar.
  - **Plano pago** (US$ 23,99/ano, 14 dias grátis): ligue "Tenho o plano pago" e o cartão muda na hora, com os números a cada 2 min.
  - O card Ilha do iPhone mostra quanto foi usado no mês. A conta é do hub e erra para mais.
- O texto dos cartões (nome da sessão e o comando/arquivo) passa pelo servidor do PushWard para a Apple entregar no iPhone. Nada do PC fica exposto na internet.

## Arquivos
- `main.js` janela e bandeja · `src/` sensores, sessões, uso, tempo e servidor · `ui/` ilha · `web/` página do celular · `hooks/` ganchos do Claude Code.
- Configuração e token de pareamento: `%APPDATA%\ClaudeHub\config.json` (apagar o token e reabrir o hub gera um novo QR e desconecta celulares antigos).
- `%APPDATA%\ClaudeHub\hub.json`: porta e token do hub aberto agora, que os ganchos do Claude leem primeiro.
- `%APPDATA%\ClaudeHub\pushward-usage.json`: atualizações e avisos do PushWard usados no mês.

## Instalar / remover
- `node install.js` coloca os ganchos no `~/.claude/settings.json` (backup em `settings.json.claudehub-backup`) e cria o atalho.
- `node install.js --remove` tira os ganchos, o atalho e a inicialização com o Windows.

## Personalizar
Na ilha aberta, ícone da paleta: tema (Gelo, Azul noite, Preto, Claude), cor de destaque, transparência, cantos, tamanho, o que aparece na ilha fechada, quais abas existem e o jeito da animação. A página do celular usa o mesmo tema.

Temas ficam em `ui/theme.js` (teste: `node test-theme.js`).
