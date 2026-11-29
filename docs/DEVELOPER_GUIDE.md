# Guia do Desenvolvedor

## Visão arquitetural

O projeto possui dois aplicativos independentes que compartilham um contrato HTTP v1:

```text
Painel Next.js ── JSON/HTTP + long-poll ── Player React Native
      │                                      │
 storage JSON + biblioteca              AsyncStorage + cache
```

O Painel é a fonte de verdade de rascunhos, publicações, vínculos e eventos. O Player mantém somente associação e uma publicação materializada para reprodução offline.

## Painel

### Inicialização

`painel/server.mjs` prepara o Next.js e cria servidor HTTP em `PAINEL_HOST`/`PORT`. `instrumentation.ts` recupera o outbox e inicia anúncio mDNS em runtime Node. `scripts/start-production.mjs` define o modo de produção de forma portável.

### Diretórios centrais

- `app/page.tsx`: dashboard de telas e pareamento.
- `app/displays/[id]/page.tsx`: editor, preview, playlist, fila, identidade, publicação e controles.
- `app/media/page.tsx`: biblioteca.
- `app/api`: fronteiras administrativas, pareamento e protocolo do Player.
- `lib/engine-types.ts`: modelo persistido e enums contratuais.
- `lib/storage.ts`: leitura, normalização, mutações, uploads, publicação, fila, vínculo e autenticação.
- `lib/player-event-channel.ts`: eventId, retenção, long-poll, ACK e persistência de eventos.
- `lib/player-outbox.ts`: ponte transacional entre mutação persistida e evento.
- `lib/config.ts`: limites e tempos fixos do produto.
- `lib/visual-contract.ts`: normalização visual.
- `lib/discovery-server.ts`: anúncio Bonjour/mDNS.

### Armazenamento

`PAINEL_STORAGE_DIR` ou `painel/storage` contém:

- `engine.json`: `EngineState` schemaVersion 1;
- `library/`: mídias pelo `storedName`;
- `player-events.json` e `.bak`: contadores, eventos e ACK;
- `uploads/` e `media/`: compatibilidade de rotas legadas.

As mutações de `engine.json` passam por uma fila em processo e usam arquivo temporário+rename. Isso protege uma única instância; não transforme o diretório em storage compartilhado nem execute múltiplos processos contra ele sem criar coordenação própria.

### Modelo

`Display` contém draft, publication, playbackControl, playerBinding e playerStatus. `Publication` é snapshot imutável por revisão, incluindo itens com metadados de mídia. `EngineState` contém biblioteca, displays, pairings, outbox e action receipts.

### APIs

Rotas administrativas estão em `app/api/displays`, `media`, `pairing` e `commands`. Rotas de Player estão em `app/api/player/v1`. Antes de modificar respostas do Player, atualize tipos/parsers, testes e `PLAYER_PROTOCOL.md`.

### Fluxo de publicação

1. O editor envia `PUT /api/displays/{id}/draft`.
2. `saveDraft` normaliza e persiste sem afetar o Player.
3. `POST /publish` chama `publishDisplay`.
4. O snapshot resolve cada `mediaId`, incrementa revision e calcula mediaRevision.
5. Um `PUBLICATION_CHANGED` entra no outbox junto ao estado.
6. `deliverPlayerOutbox` cria evento durável e marca a entrega.
7. O Player recebe evento e consulta revision/manifest.

### Fluxo de eventos

Controles/fila recebem `actionId`; `actionReceipts` evita reaplicar retry e detecta reutilização conflitante. O outbox impede perda entre persistência e enqueue. `player-event-channel` entrega somente IDs maiores que o cursor, retém pendentes e compacta terminais. ACK é idempotente.

### Fluxo de mídia

`POST /api/media` valida tamanho, assinatura e MIME, calcula SHA-256, grava arquivo e depois metadados. Manifestos expõem descritores imutáveis. Exclusão consulta uso em draft/publicação. Rotas legadas de imagem existem, mas o Player atual usa a biblioteca v1.

## Player

### Arquivos centrais

- `App.tsx`: máquina de estados de UI, pareamento, sincronização e reprodução.
- `src/protocol.ts`: tipos e parser defensivo do manifesto.
- `src/cache.ts`: download, tamanho/SHA-256, promoção e publicação ativa.
- `src/event-connection.ts`: long-poll, cursor, deduplicação, ACK e presença.
- `src/discovery.ts`: descoberta DNS-SD.
- `src/manual-connection.ts`: normalização de URL e conexão direta.
- `src/polling.ts`: polling/retry e erros semânticos.
- `src/publication-sync-coordinator.ts`: coalescência de revisões.
- `src/orientation.ts`: contrato com orientação Android.
- `plugins/withAndroidTvPlayer.js`: ajustes nativos reproduzíveis para Android TV.
- `android/app/src/main/java/.../PlayerSystemModule.kt`: recursos nativos, incluindo SHA-256 e orientação.

### Boot e offline

O Player lê vínculo e publicação ativa antes de decidir a tela. Cache só é reutilizado quando pertence ao mesmo display. Mídias validadas ganham URI local; a publicação ativa só é persistida depois do preparo completo. Trocar vínculo não deve ativar cache de outra tela.

### Eventos

`PlayerEventConnectionService` mantém no máximo um long-poll, persiste cursor por associação e uma fila de ACKs. A lease/generation impede uma associação antiga de escrever cursor depois de troca. Eventos de reprodução entram no controlador; fila atualiza overlay operacional; publicação agenda sync sem bloquear comandos.

## Player Android

### Desenvolvimento

Instale JDK 17 e Android Studio/SDK. Defina `ANDROID_HOME` ou deixe o Android Studio gerar seu `local.properties` local (não distribua esse arquivo).

```bash
cd player
npm ci
npm run android
```

Um aparelho com depuração USB ou emulador deve estar disponível. O projeto usa módulos nativos; prefira `expo run:android` ou Android Studio em vez de Expo Go.

### APK debug

```bash
cd player/android
./gradlew assembleDebug       # macOS/Linux
gradlew.bat assembleDebug     # Windows
```

Saída usual: `android/app/build/outputs/apk/debug/app-debug.apk`. A debug keystore é apenas para desenvolvimento e não deve ser usada em distribuição.

### Criar sua própria keystore

Execute fora do repositório e guarde o arquivo em local protegido:

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore minha-chave-upload.jks -alias minha-chave -keyalg RSA -keysize 2048 -validity 10000
```

Não reutilize exemplos de senha. Faça backup da chave; perder a chave pode impedir atualizações do aplicativo.

Defina as propriedades no arquivo pessoal `~/.gradle/gradle.properties` (Windows: `%USERPROFILE%\.gradle\gradle.properties`), nunca no pacote:

```properties
PAINEL_UPLOAD_STORE_FILE=/caminho/absoluto/fora/do/projeto/minha-chave-upload.jks
PAINEL_UPLOAD_STORE_PASSWORD=SUA_SENHA
PAINEL_UPLOAD_KEY_ALIAS=minha-chave
PAINEL_UPLOAD_KEY_PASSWORD=SUA_SENHA_DA_CHAVE
```

Então gere:

```bash
cd player/android
./gradlew assembleRelease     # APK
./gradlew bundleRelease       # AAB
```

Confira a assinatura antes de distribuir. As credenciais da Play Store não são necessárias para compilar e não devem ficar no código.

### applicationId/package

O ID atual aparece em `app.json`, `android/app/build.gradle`, namespace e caminhos Kotlin. Uma troca exige atualização coordenada do package/namespace, diretórios e declarações Kotlin, seguida por clean build. Não faça substituição textual cega. Veja `CUSTOMIZATION.md`.

## Pontos de extensão

- Novo widget: tipos em ambos os lados, validação de draft/manifesto e renderer no Player.
- Novo evento: union de tipos, outbox, endpoint produtor, handler e testes de deduplicação/ACK.
- Novo formato de mídia: classificação/upload, descritor, downloader/cache e componente de reprodução.
- Persistência alternativa: mantenha invariantes de atomicidade, serialização, outbox e IDs idempotentes.
- Player alternativo: implemente somente `PLAYER_PROTOCOL.md`; não precisa usar React Native.

## Testes e critérios

Rode lint/build/testes do Painel e typecheck/testes do Player. Para mudança Android, rode `assembleDebug`. Para mudança protocolar, teste falha de rede, cache anterior, SHA-256, reconexão, evento duplicado, ACK perdido e troca de associação.

## Limites arquiteturais atuais

- Administração sem autenticação: LAN confiável.
- Estado local em arquivos: uma instância de servidor por storage.
- Download de mídia v1 não exige binding headers; mediaId opaco não substitui hardening de Internet.
- Conexão manual com replace é operação confiável de rede local.
