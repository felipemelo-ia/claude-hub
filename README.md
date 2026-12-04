# Claude Hub

Uma ilha flutuante no topo da tela (estilo Dynamic Island) que acompanha o seu computador e o Claude Code, com página para o celular.

- Mostra o que o Claude está fazendo e deixa permitir ou negar pedidos pela ilha ou pelo celular.
- CPU, memória, GPU, rede, uso do Claude, música e tempo.
- Arraste para mover; minimize numa pílula (Ctrl+Alt+I).
- Personalize: 4 temas, cor de destaque, transparência, cantos, tamanho, conteúdo, abas e animação.
- Tudo roda no seu computador.

<p align="center"><img src="docs/ilha-gelo.png" width="49%" alt="Ilha aberta no tema Gelo"> <img src="docs/ilha-noite.png" width="49%" alt="Ilha aberta no tema Azul noite"></p>
<p align="center"><img src="docs/permissao.png" width="49%" alt="Pedido de permissão do Claude na ilha"> <img src="docs/personalizar.png" width="49%" alt="Menu de personalização"></p>

## Instalar pelo Claude Code (mais fácil)
Abra o Claude Code, cole a mensagem abaixo e aceite os pedidos de permissão:

```
Instala essa ilha no meu PC: https://github.com/felipemelo-ia/claude-hub
Siga o CLAUDE.md do repositório.
```

## Instalar na mão
Veja [INSTALAR.md](INSTALAR.md).

## Onde funciona
| Sistema | Situação |
|---|---|
| Windows 10/11 | completo (é onde foi testado) |
| macOS e Linux | experimental: sem GPU, rede, bateria e música; **ainda não testado nesses sistemas** |
| Celular (iPhone/Android) | página no navegador, no mesmo Wi-Fi |

## Desenvolvimento
- `npm start` abre o app; `node test-theme.js` testa os temas.
- `npx electron . --snap=pasta` gera capturas de cada tela e um auto-teste (`teste.json`). Use um `APPDATA` temporário para não mexer na sua configuração.

Projeto pessoal, sem ligação com a Anthropic ou a Apple. Licença [MIT](LICENSE).
