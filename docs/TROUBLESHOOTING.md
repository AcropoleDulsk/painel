# Solução de Problemas

## Painel não inicia

1. Execute `node --version`; precisa ser 20.9 ou superior.
2. Execute `npm --version` e depois `npm ci` dentro de `painel`.
3. Confira se o terminal está realmente na pasta `painel`.
4. Rode `npm run storage:init`; se disser que `engine.json` é inválido, preserve a pasta e restaure um backup válido em vez de apagá-la.
5. Leia a primeira mensagem de erro completa. Permissão negada costuma indicar pasta/storage sem escrita.

## Porta 3000 ocupada

Windows:

```bat
set PORT=3001
npm start
```

PowerShell: `$env:PORT=3001; npm start`. macOS/Linux: `PORT=3001 npm start`. Use a mesma porta na URL do Player. Não finalize processos desconhecidos sem identificar o proprietário.

## Funciona no computador, mas não por IP

- Use IPv4 da interface ativa, não `localhost` nem `127.0.0.1` no Android.
- Confirme que `PAINEL_HOST` não foi definido como `127.0.0.1`.
- No navegador do Android, tente `http://IP:3000/api/discovery`.
- Permita conexões de entrada para Node.js no firewall apenas na rede privada.
- Redes de convidados/corporativas podem bloquear comunicação entre clientes.

## Player não encontra o Painel automaticamente

mDNS precisa atravessar a rede local. Confirme mesma Wi-Fi/VLAN, desative isolamento AP/client, verifique multicast e permissão de rede. VPN no aparelho/computador pode interferir. Use conexão manual como fallback em LAN confiável.

## Conexão manual falha

- Formato LAN: `http://192.0.2.10:3000` (substitua pelo IP real).
- Não use IP de exemplo da documentação.
- Confirme `/api/discovery` pelo navegador do Android.
- Copie o displayId do card da tela, sem usar o nome.
- `DISPLAY_OCCUPIED` significa outro Player vinculado. Só substitua se você administra aquela tela e está em rede confiável.
- `PLAYER_UNLINKED` exige novo pareamento/vínculo.

Não exponha o Painel na Internet para “resolver” conectividade e não faça port forwarding da porta 3000.

## Código de pareamento não aparece/expirou

Reinicie a descoberta no Player. O código tem seis dígitos e expira em 15 minutos. Verifique relógio do computador e se o Painel recebeu o dispositivo pendente.

## Tela vinculada, mas sem conteúdo

- Edite e **publique/aplique**; salvar rascunho não envia conteúdo.
- Uma tela `content` precisa de pelo menos uma mídia.
- Veja status/revisão do Player no Painel.
- Confirme espaço livre e rede durante o primeiro download.
- Se houver erro de hash, reenvie um arquivo íntegro; não edite manualmente `storage/library`.

## Mídia não aparece ou vídeo não reproduz

Use JPEG/PNG/WebP/GIF/MP4 dentro dos limites. MP4 é um contêiner; codecs incomuns podem não ser suportados pelo Android. Teste H.264/AAC quando precisar de ampla compatibilidade. `contain` preserva o quadro; `cover` pode recortar. Não renomeie outro formato para `.mp4`.

## Cache ou conteúdo antigo

Primeiro publique novamente e confira a revisão. O Player mantém a última publicação válida offline. Use “Limpar cache” no Player somente se necessário; isso remove mídia/publicação local, preservando o vínculo, e exigirá novo download. Não limpe dados do app se deseja preservar associação.

## Orientação incorreta

Confira a orientação da tela no Painel, publique e aguarde sincronização. Use a variante `inverted` para montagem girada. Alguns fabricantes aplicam políticas próprias de rotação; confirme que o app está em primeiro plano e use build nativo.

## Relógio/data errados

São calculados localmente pelo Android. Corrija data, hora e fuso no aparelho. O Painel não transmite a hora corrente.

## Voz da fila não funciona

Ative voz na configuração de fila, confirme volume/idioma e mecanismo Text-to-Speech instalado no Android. A chamada precisa conter senha ou nome. Repetir gera novo evento de voz/overlay.

## `npm ci` falha

- Confirme Internet/DNS e ausência de proxy corporativo incorreto.
- Não remova `package-lock.json`.
- Apague `node_modules` apenas se você entende que ele é regenerável; depois execute `npm ci`.
- Erros de módulo nativo Android também podem exigir SDK/JDK, não somente npm.

O npm pode mostrar avisos de pacotes depreciados e auditoria no toolchain Expo. Isso não significa que a instalação falhou. Consulte `SECURITY.md`; não use `npm audit fix --force` automaticamente, pois a correção atual propõe migração principal do Expo.

## Build Android falha

1. Use JDK 17 (`java -version`).
2. Instale SDK pelo Android Studio e defina `ANDROID_HOME`, ou gere seu `local.properties` local.
3. Execute `npm ci` em `player` antes do Gradle.
4. Windows: `android\gradlew.bat assembleDebug`; macOS/Linux: `cd android && ./gradlew assembleDebug`.
5. Aceite licenças do SDK solicitadas pelo Android Studio.
6. Não use Expo Go para validar módulos nativos deste Player.

## Release pede assinatura

Isso é esperado. O produto não contém chave. Gere sua própria keystore e configure as quatro propriedades `PAINEL_UPLOAD_*` no `~/.gradle/gradle.properties`, conforme `DEVELOPER_GUIDE.md`. Não use a debug key em produção.

## Firewall e segurança

Abra somente a porta configurada para a sub-rede local necessária. As APIs administrativas não têm login. Acesso externo exige VPN ou camada autenticada e revisão específica. Consulte `SECURITY.md`.
