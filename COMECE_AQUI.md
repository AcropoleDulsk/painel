# Comece aqui

Bem-vindo ao **Painel Digital**. A instalação começa vazia, sem telas, mídias ou dispositivos de outra instalação.

> Use o Painel em uma rede local confiável. Não abra a porta 3000 diretamente para a Internet. Esta versão não possui login administrativo.

## 1. Quero apenas usar o sistema

Você precisa apenas do **Node.js 20.9 ou mais recente** no computador. Android Studio, JDK, Android SDK, Gradle e keystore **não são necessários** para o uso normal.

### Instalar o Painel

- Windows: execute `install.bat`. Ao terminar, execute `INICIAR_PAINEL.bat` sempre que quiser iniciar.
- macOS/Linux: execute `chmod +x install.sh`, depois `./install.sh`. Para iniciar novamente, entre em `painel/` e execute `npm start`.

O instalador baixa as dependências, prepara o storage inicial e gera o build de produção. Depois de iniciar, abra `http://localhost:3000`.

### Instalar e conectar o Player

1. Copie `APLICATIVO PRONTO/Painel Digital Player.apk` para o Android ou TV Box e instale-o. Talvez seja necessário permitir a instalação a partir dessa origem nas configurações do aparelho.
2. Mantenha o Android e o computador na mesma rede Wi-Fi/LAN.
3. No Player, escolha localizar o Painel. Ele mostrará um código de seis dígitos.
4. No Painel, aceite o dispositivo e escolha ou crie a tela.
5. Envie a mídia, monte a playlist e publique/aplique a tela.

Se a localização automática não funcionar, use a conexão manual com `http://IP_DO_COMPUTADOR:3000` e o ID mostrado no Painel, somente em rede confiável.

## 2. Quero modificar o sistema

- `painel/` contém o código-fonte do Painel web.
- `player/` contém o código-fonte completo do Player Android.

O modo `cd painel && npm run dev` é destinado ao desenvolvimento. Para modificar/recompilar o Player, instale as ferramentas Android descritas em [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md#player-android) e use sua própria assinatura. Nenhuma keystore ou credencial do fornecedor acompanha o produto.

## Ajuda

- Manual completo: [docs/KORELY_DOCUMENTATION.md](docs/KORELY_DOCUMENTATION.md)
- Erros comuns: [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md)
- Personalização: [docs/CUSTOMIZATION.md](docs/CUSTOMIZATION.md)
- Arquitetura e código: [docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md)
