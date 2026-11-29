# Guia de Personalização

Faça uma cópia/controle de versão privado antes de alterar código. O produto não é preparado para publicação pública automática.

## Alterações simples, sem programação

Na interface de cada tela você pode alterar nome, finalidade, orientação, playlist, duração, fit, transições, layout, widgets, aviso, QR, fila, cores, aparência e logo. Essas alterações pertencem ao storage da instalação e chegam ao Player ao publicar.

## Branding do Painel

| Alteração | Onde | Nível |
|---|---|---|
| Nome/textos da interface | `painel/app` | programação React/TypeScript |
| Metadados/título | `painel/app/layout.tsx` | simples no código |
| Logo público | `painel/public/korely.png`, `logo.svg` e referências | assets + código |
| Cores/layout global | `painel/app/globals.css` e CSS modules | CSS |
| Links institucionais | `painel/lib/branding.ts` | simples no código |
| Componentes/funcionalidades | `painel/app` e `painel/lib` | programação |

Não confunda branding do produto com `identity` de uma tela; identidade de tela é configurável na UI e faz parte do manifesto.

## Branding do Player

| Alteração | Onde | Observação |
|---|---|---|
| Nome exibido | `player/app.json` (`expo.name`) e `android/app/src/main/res/values/strings.xml` | mantenha coerentes |
| Logos/tela inicial | `player/assets` e referências em `App.tsx`/`app.json` | preserve dimensões/transparência |
| Ícone Android | `player/assets/icon.png`, imagens adaptive/monochrome e recursos `mipmap-*` | `expo prebuild` pode regenerar nativos |
| Banner Android TV | `player/assets/tv-banner.png`, plugin e `android/.../drawable-xhdpi/tv_banner.png` | proporção de banner TV |
| Cores e componentes | `player/App.tsx`, `src/branding.ts` | React Native |
| Links institucionais | `player/src/branding.ts` | ajuste URLs reais |

Depois de alterar assets/config de Expo, revise o diff de `player/android`; não apague módulos Kotlin ou mudanças do plugin.

## Package/applicationId Android

Essa mudança exige conhecimento Android e define a identidade do aplicativo nas lojas. Escolha um ID de domínio reverso exclusivo, por exemplo `com.suaempresa.seuplayer`.

Atualize de forma coordenada:

1. `player/app.json`: `expo.android.package`.
2. `player/android/app/build.gradle`: `namespace` e `applicationId`.
3. Linhas `package ...` dos arquivos Kotlin em `android/app/src/main/java`.
4. Mova os arquivos Kotlin para diretórios correspondentes ao novo package.
5. Procure referências ao ID antigo em `player/android`.
6. Execute `./gradlew clean` e um build debug antes do release.

Não automatize isso com substituição global: um rename parcial compila de forma inconsistente ou quebra autolinking. Alterar applicationId cria outro aplicativo; usuários do ID antigo não recebem atualização do novo.

## Versão Android

Mantenha `version`/`versionCode` em `app.json` e `versionName`/`versionCode` no `build.gradle` conforme o fluxo adotado. Lojas exigem `versionCode` crescente.

## Assinatura própria

Crie e guarde sua keystore fora do projeto. Configure propriedades no arquivo Gradle do seu usuário, conforme `DEVELOPER_GUIDE.md`. Nunca coloque senha, keystore, `.jks`, service account ou credencial de loja no ZIP/repositório.

## Alterações funcionais

- Novos campos do manifesto exigem produtor, tipos, parser, renderer, testes e documentação.
- Novos eventos exigem idempotência, cursor, ACK e comportamento offline.
- Novas mídias exigem validação de conteúdo no servidor e integridade/cache no Player.
- Autenticação administrativa ou publicação na Internet é projeto de segurança separado; não basta adicionar uma senha em uma rota.

Antes de distribuir uma personalização, rode os comandos de qualidade do `DEVELOPER_GUIDE.md` e gere um pacote novo com o scanner.
