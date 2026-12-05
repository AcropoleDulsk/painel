<p align="center"><a href="#bugs-e-prs"><img src="https://img.shields.io/badge/%F0%9F%90%9E%20Bugs%20e%20PRs-leia%20antes%20de%20abrir-ef4444?style=for-the-badge" alt="Bugs e PRs: leia antes de abrir"></a></p>

# Painel Digital

Transforma qualquer TV numa tela de recepção. Você sobe a imagem ou o vídeo no computador e ele aparece na TV.

Um painel web roda no seu computador e um app Android, instalado na TV Box ou na própria TV, mostra o conteúdo. Funciona na rede local e vem com o código-fonte inteiro.

## Hoje a cancela tá liberada 🚧

Os outros projetos que eu dou de graça têm pedágio. Esse não tem.

Eu vendia esse sistema. Agora ele é bônus: baixa, usa, instala no cliente e cobra pela instalação. Ninguém confere nada na saída.

Se quiser agradecer, segue o **[@mongarde_](https://x.com/mongarde_)** no X e dá uma olhada no **[deidegraca.com.br](https://deidegraca.com.br)**: lá tem os outros projetos e o que eu vendo.

---

## O que ele faz

- **Várias telas**, cada uma com a sua playlist de imagens e vídeos, na horizontal ou na vertical.
- **Rascunho e publicação**: você monta com calma e só vai pra TV quando clica em publicar.
- **Layouts com regiões e widgets**: vídeo de um lado, avisos e logo do outro.
- **Fila e chamadas**: chama a senha na TV com voz (`A001`, nome, guichê), com histórico.
- **Avisos** por cima do conteúdo e a sua **logo** em todas as telas.
- **Continua tocando sem internet**: o app guarda tudo no aparelho e só troca quando a nova publicação chegou inteira.
- **Pareamento por código** de 6 dígitos: a TV mostra o código e você aceita no painel.

## Começar

Precisa do [Node.js 20.9+](https://nodejs.org).

```bash
git clone https://github.com/matheusmongarde/painel.git
cd painel
./install.sh            # no Windows: install.bat
cd painel && npm start  # no Windows: INICIAR_PAINEL.bat
```

Abra **http://localhost:3000**.

### Na TV

1. O aplicativo já vem pronto na pasta **`APLICATIVO PRONTO/`** (`Painel Digital Player.apk`), ou baixe na [página de Releases](https://github.com/matheusmongarde/painel/releases/latest). Instale na TV Box ou TV Android (permita instalar de fonte desconhecida).
2. Deixe a TV e o computador na mesma rede.
3. No app, escolha **localizar o Painel**: ele mostra um código de 6 dígitos.
4. No painel, aceite o aparelho, escolha a tela, monte a playlist e publique.

Não achou sozinho? Use a conexão manual com `http://IP_DO_COMPUTADOR:3000`.

## ⚠️ Segurança

Feito pra **rede local**. No próprio computador (`localhost`) o painel abre direto; **de qualquer outro aparelho da rede ele pede a senha do painel**, que aparece na janela do servidor e fica em `painel/storage/senha-do-painel.txt` (ou defina a sua em `PAINEL_SENHA`). As TVs continuam conectando sozinhas pelo pareamento, sem senha. Mesmo assim, não abra a porta 3000 pra internet: use VPN. Detalhes em [SECURITY.md](SECURITY.md).

## Documentação

- [Comece aqui](COMECE_AQUI.md)
- [Manual completo](docs/KORELY_DOCUMENTATION.md)
- [Arquitetura e desenvolvimento](docs/DEVELOPER_GUIDE.md) · [Protocolo do Player](docs/PLAYER_PROTOCOL.md)
- [Personalizar (nome, cores, ícone do app)](docs/CUSTOMIZATION.md) · [Problemas comuns](docs/TROUBLESHOOTING.md)

## Estrutura

- `painel/`: painel web (Next.js) com as APIs e o armazenamento local.
- `APLICATIVO PRONTO/`: o APK do Player, pronto pra instalar.
- `player/`: código do app Android (Expo/React Native). Pra recompilar e assinar o seu próprio APK, veja o guia de desenvolvimento.

## Licença

MIT. Faça o que quiser, inclusive vender a instalação.

## Bugs e PRs

**Este projeto é de vocês.** O código está inteiro aqui, de graça. Baixe, modifique, adapte para o seu cliente, venda, monte sua empresa em cima dele e vá ganhar dinheiro. Sério, fique à vontade: foi para isso que ele foi aberto.

**Não aceitamos Pull Requests.** 🙏 Não é falta de humildade: PR foge do escopo do projeto e atrapalha o desenvolvimento local. Quer algo diferente? Faça um fork e deixe do seu jeito. Os Pull Requests estão desligados neste repositório.

**Achou um bug ou um problema?** Abra uma [issue](../../issues) contando o que aconteceu e como reproduzir. A gente vai ter o maior prazer do mundo em corrigir. 💚

**Não colocamos empresas comerciais nos nossos projetos.** Todas as funções são grátis, 0800, para todo mundo. Integração, patrocínio ou serviço pago de terceiro não entra, nem por PR nem por issue.

**Bots abrindo PR e issue automática:** economizem seus tokens. Vão ser fechados sem leitura. 😄
