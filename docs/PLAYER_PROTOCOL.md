# Player Protocol v1

## Escopo e segurança

Este documento descreve a implementação real entre Painel Digital e Player. Exemplos são fictícios. O protocolo atual pressupõe LAN confiável: endpoints administrativos e conexão inicial não formam uma fronteira segura para Internet pública. Não faça port forwarding direto.

`serverUrl` é a origem HTTP(S), sem barra final, por exemplo `http://192.0.2.10:3000`. IDs são opacos; não deduza significado do formato.

## Fluxo de referência

```text
localizar/configurar Painel
→ obter ou criar playerId
→ parear ou conectar manualmente
→ armazenar displayId + bindingToken
→ consultar revision/manifest
→ baixar mídia
→ validar tamanho e SHA-256
→ ativar/cachear publicação
→ abrir long-poll de eventos
→ executar em ordem
→ persistir cursor
→ enfileirar/enviar ACK
→ enviar status
→ manter publicação offline
→ reconectar e retomar
```

## Autenticação

Depois do vínculo, envie em endpoints marcados como autenticados:

```http
X-Player-Id: player-ficticio-01
X-Binding-Token: 64-caracteres-hexadecimais-ficticios
```

O token é segredo local da associação. `playerId`, token e display precisam coincidir. `403 PLAYER_UNLINKED` significa apagar/invalidar a associação e pedir novo vínculo. O endpoint de mídia v1 não autentica; isso é uma limitação deliberadamente documentada da implementação LAN atual.

## Descoberta

O Painel anuncia DNS-SD/mDNS:

| Propriedade | Valor |
|---|---|
| service type | `_paineldigital._tcp.local` |
| protocol | `tcp` |
| porta | mesma de `PORT` (3000 por padrão) |
| TXT `protocol` | `1` |
| TXT `product` | `painel-digital` |

Valide o serviço encontrado com `GET /api/discovery`.

### GET /api/discovery

**Autenticação:** nenhuma. **Parâmetros/body:** nenhum.

**200:**

```json
{"service":"paineldigital","protocolVersion":1,"name":"Painel Digital"}
```

**Erros:** falha de transporte/HTTP indica serviço incompatível ou indisponível.

## Pareamento oficial

### POST /api/pairing/request

**Autenticação:** nenhuma. **Body:**

```json
{"playerId":"player-ficticio-01","playerName":"TV Recepção","platform":"Android / Player","protocolVersion":1}
```

**201:** `{"token":"token-opaco-de-48-hex-ficticio","code":"123456","expiresAt":"2030-01-02T12:15:00.000Z"}`.

**400:** JSON inválido, playerId menor que 12/maior que 128 ou versão diferente de 1.

Repita como heartbeat durante a tela de descoberta; o Painel atual renova o pairing do mesmo Player. O código expira após 15 minutos.

### GET /api/pairing/status/{token}

**Autenticação:** o token de pairing está na rota. **Parâmetro:** token hexadecimal de 48 caracteres. **Body:** nenhum.

**200 pendente:**

```json
{"status":"pending","displayId":null,"displayName":null,"bindingToken":null}
```

**200 concluído:**

```json
{"status":"claimed","displayId":"a1b2c3d4e5f6","displayName":"Recepção","bindingToken":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}
```

**400:** formato inválido. **404:** expirado/inexistente. Consulte a cada ~2 segundos durante o fluxo e armazene o vínculo somente quando os três campos estiverem presentes.

### POST /api/pairing/claim (administrativo)

Executado pelo Painel, não por um Player autônomo. **Autenticação:** nenhuma; LAN confiável. **Body:** código e `displayId`, ou código+nome+orientação para criar tela; `replace:true` substitui vínculo.

**200:** `{ "display": Display }`. **404:** `PAIRING_NOT_FOUND` ou `DISPLAY_NOT_FOUND`. **409:** `DISPLAY_OCCUPIED`.

## Conexão manual

### POST /api/player/v1/connect

**Autenticação:** nenhuma; use somente em LAN confiável. **Body:**

```json
{"displayId":"a1b2c3d4e5f6","playerId":"player-ficticio-01","replace":false}
```

**200:**

```json
{"displayId":"a1b2c3d4e5f6","displayName":"Recepção","bindingToken":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef","protocolVersion":1}
```

**400 `INVALID_REQUEST`:** campos inválidos. **404 `DISPLAY_NOT_FOUND`.** **409 `DISPLAY_OCCUPIED`:** já vinculado; `replace:true` força substituição e pressupõe administração confiável.

### POST /api/player/v1/disconnect

**Autenticação:** headers de vínculo. **Body:** `{"displayId":"a1b2c3d4e5f6"}`.

**204:** desvinculado. **404 `DISPLAY_NOT_FOUND`.** **403 `PLAYER_UNLINKED`.**

## Publicação e manifesto

### GET /api/player/v1/displays/{displayId}/revision

**Autenticação:** headers de vínculo. **Body/parâmetros:** nenhum.

**200 sem publicação:** `{"revision":null}`.

**200 publicado:**

```json
{"revision":7,"mediaRevision":4,"publishedAt":"2030-01-02T12:00:00.000Z"}
```

**404 `DISPLAY_NOT_FOUND`.** **403 `PLAYER_UNLINKED`.** Resposta `Cache-Control: no-store`.

### GET /api/player/v1/displays/{displayId}/manifest

**Autenticação:** headers de vínculo. **Body/parâmetros:** nenhum.

**200:** manifesto abaixo. Header `ETag: "display-{displayId}-{revision}"`, sem cache HTTP.

**404 `DISPLAY_NOT_FOUND`.** **403 `PLAYER_UNLINKED`.** **409 `NOT_PUBLISHED`:** vínculo válido, ainda sem publicação.

```json
{
  "protocolVersion": 1,
  "displayId": "a1b2c3d4e5f6",
  "revision": 7,
  "mediaRevision": 4,
  "purpose": "content",
  "visualContractVersion": 1,
  "publishedAt": "2030-01-02T12:00:00.000Z",
  "orientation": "landscape",
  "layout": {"type":"fullscreen"},
  "regions": {"main":{"kind":"playlist"}},
  "identity": {"primaryColor":"#2563eb","supportColor":"#0f172a","font":"system","appearance":"dark"},
  "notice": {"title":"","message":"","showDateTime":false,"template":"centered"},
  "widgets": [],
  "queue": {"enabled":false,"mode":"ticket_counter","historyLimit":5,"voiceEnabled":false,"noShowEnabled":false,"current":null,"history":[],"sequence":0,"prefix":"A","overlaySeconds":6},
  "playlist": {"loop":true,"items":[]}
}
```

`revision` cresce em toda publicação. `mediaRevision` cresce quando identidades de mídia, imagem do aviso ou logo mudam; se só metadados/editorial mudar, o Player pode reutilizar arquivos já validados.

### GET /api/player/v1/media/{mediaId}

**Autenticação:** nenhuma na v1 atual. **Parâmetro:** ID de mídia opaco. **Body:** nenhum.

**200:** bytes, `Content-Type`, `Content-Length`, ETag SHA-256 e cache imutável de um ano. **404 `MEDIA_NOT_FOUND`.** Nunca execute conteúdo antes de conferir tamanho e SHA-256 do descritor.

## Dicionário do manifesto

### Manifest

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| protocolVersion | inteiro | sim | Versão exata do contrato | `1` |
| displayId | string | sim | ID opaco da tela | `a1b2c3d4e5f6` |
| revision | inteiro ≥1 | sim | Revisão editorial | `7` |
| mediaRevision | inteiro ≥0 | sim no Painel | Revisão das identidades de mídia | `4` |
| purpose | enum | sim no Painel | `content`, `queue`, `notice` | `content` |
| visualContractVersion | inteiro | sim no Painel | Contrato visual | `1` |
| publishedAt | ISO 8601 | sim | Horário da publicação | `2030-01-02T12:00:00.000Z` |
| orientation | enum | sim | `landscape`, `portrait`, `landscape-inverted`, `portrait-inverted` | `landscape` |
| layout | objeto | sim | Layout publicado | `{"type":"fullscreen"}` |
| regions | objeto | sim | Região principal aponta para playlist | `{"main":{"kind":"playlist"}}` |
| identity | objeto | sim no Painel | Identidade visual | veja abaixo |
| notice | objeto | sim | Aviso | veja abaixo |
| widgets | Widget[] | sim | Widgets, até 12 normalizados no Painel | `[]` |
| queue | Queue | sim | Configuração/estado da fila | veja abaixo |
| playlist | objeto | sim | `loop:true` e items | veja abaixo |

### Item e mídia

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| item.id | string | sim | ID opaco do item | `111111111111` |
| item.order | inteiro ≥0 | sim | Ordem | `0` |
| item.type | enum | sim | `image`, `gif`, `video` | `image` |
| item.durationSeconds | inteiro ≥1 | imagem/GIF | Duração; omitida em vídeo | `10` |
| item.fitMode | enum | sim | `contain` ou `cover` | `contain` |
| item.transition | enum | sim | `none`, `fade`, `slide-left`, `slide-right` | `fade` |
| item.transitionDurationMs | enum numérico | sim | `300`, `500`, `1000` | `500` |
| item.media | MediaDescriptor | sim | Arquivo | veja abaixo |
| media.url | string URL/path | sim | URL absoluta HTTP(S) ou `/...` | `/api/player/v1/media/abcdef123456` |
| media.mimeType | string | sim | MIME servido | `image/png` |
| media.size | inteiro >0 | sim | Bytes exatos | `34567` |
| media.sha256 | hex 64 | sim | SHA-256 minúsculo | `aaaaaaaa...` (64) |

### Identity e logo

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| primaryColor | string | sim | Cor primária CSS normalizada | `#2563eb` |
| supportColor | string | sim | Cor de apoio | `#0f172a` |
| font | enum | sim | `system`, `humanist`, `rounded` | `system` |
| appearance | enum | sim | `light`, `dark` | `dark` |
| logoMediaId | string | não | Referência administrativa preservada no snapshot | `abcdef123456` |
| logo | MediaDescriptor | não | Logo baixável e validável | `{"url":"/...","mimeType":"image/png",...}` |

### Notice

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| title | string | sim | Título | `Atenção` |
| message | string | sim | Texto principal | `Reunião às 14h` |
| image | MediaDescriptor | não | Imagem offline do aviso | `{...}` |
| qrValue | string | não | Valor codificado no QR | `https://example.invalid/info` |
| showDateTime | boolean | sim | Exibe data/hora local | `true` |
| template | enum | sim | `centered`, `editorial` | `centered` |

### Widget e config

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| id | string | sim | Identidade do widget | `clock-1` |
| type | enum | sim | `text`, `clock`, `date`, `qr`, `notice`, `ticker` | `clock` |
| region | enum | sim | `main`, `sidebar`, `bottom`, `secondary`, `overlay` | `sidebar` |
| config.content | string | depende | Texto, valor QR ou faixa | `Bem-vindo` |
| config.format | enum | não | `12h` ou `24h` | `24h` |
| config.size | enum | não | `small`, `medium`, `large` | `large` |
| config.align | enum | não | `left`, `center`, `right` | `center` |
| config.weight | enum | não | `regular`, `bold` | `bold` |
| config.contrast | boolean | não | Contraste visual | `true` |
| config.speed | enum | não | `slow`, `normal`, `fast` para ticker | `normal` |
| config.position | enum | não | 9 âncoras ou `bottom-span` | `top-right` |

Relógio/data são calculados no Player. QR usa `config.content`. Texto/faixa usam `content`; ticker usa `speed`. O widget notice usa o conteúdo transmitido no config. Não existe chamada remota separada para atualizar relógio.

### Queue e chamada

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| enabled | boolean | sim | Fila ativa | `true` |
| mode | enum | sim | `ticket`, `ticket_counter`, `name`, `name_location`, `full` | `ticket_counter` |
| historyLimit | inteiro 1..10 | sim | Retenção exibida | `5` |
| voiceEnabled | boolean | sim | Player fala chamada | `true` |
| noShowEnabled | boolean | sim | Permite estado ausente | `false` |
| current | QueueCall/null | sim | Chamada atual | `{...}` |
| history | QueueCall[] | sim | Mais recente primeiro | `[]` |
| sequence | inteiro ≥0 | sim | Contador para próxima senha | `12` |
| prefix | string até 4 | sim | Prefixo alfanumérico | `A` |
| overlaySeconds | número 3..15 | sim | Tempo da sobreposição | `6` |
| destinationLabel | string | não | Rótulo administrativo do destino | `Guichê` |
| destinationRequired | boolean | não | Exige `location` | `true` |
| call.id | string | sim | ID opaco da chamada | `abcdef123456` |
| call.ticket | string | não | Senha/número já formatado | `A012` |
| call.name | string | não | Nome | `Maria` |
| call.location | string | não | Destino/guichê | `Guichê 3` |
| call.status | enum | não | `waiting`, `called`, `in_service`, `completed`, `no_show` | `called` |
| call.calledAt | ISO 8601 | sim | Momento da chamada | `2030-01-02T12:00:00.000Z` |
| call.serviceStartedAt | ISO 8601 | não | Início do atendimento | `2030-01-02T12:01:00.000Z` |
| call.completedAt | ISO 8601 | não | Conclusão/ausência | `2030-01-02T12:05:00.000Z` |
| call.updatedAt | ISO 8601 | não | Última transição | `2030-01-02T12:05:00.000Z` |

Senha/número/prefixo já chegam em `call.ticket`; o Player não deve regenerá-los. Destino/guichê é `location`. A chamada atual e o histórico chegam no manifesto; chamadas operacionais em tempo real chegam no payload do evento. Overlay usa `overlaySeconds`, voz usa `voiceEnabled`, e repeat chega como `QUEUE_REPEAT` com a mesma estrutura de call e novo `calledAt`.

## Eventos e long-poll

### GET /api/player/v1/displays/{displayId}/events?after={cursor}

**Autenticação:** headers de vínculo. **Parâmetro:** `after`, inteiro seguro ≥0; use último cursor persistido ou 0. **Body:** nenhum.

**200:** `{"events":[PlayerEvent,...]}`. **204:** nenhum evento após espera de até 25 s. **400 `INVALID_CURSOR`.** **403/404:** vínculo/display.

Abra nova requisição imediatamente após 200/204. Nunca mantenha polls concorrentes para a mesma associação. Erro de transporte usa backoff; 204 não é erro.

### PlayerEvent

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| eventId | inteiro seguro | sim | Ordenação/cursor por display | `1893456000000001` |
| displayId | string | sim | Tela | `a1b2c3d4e5f6` |
| type | enum | sim | Tipo abaixo | `NEXT` |
| payload | objeto | sim | Dados do evento | `{"sequence":8}` |
| createdAt | ISO 8601 | sim | Criação | `2030-01-02T12:00:00.000Z` |
| expiresAt | ISO/null | sim | Expiração ou retenção indefinida | `null` |
| actionId | string | não | Idempotência ponta a ponta | `action-demo-0001` |

| Tipo | Payload real | Ação |
|---|---|---|
| `PLAY` | `{sequence}` | reproduzir |
| `PAUSE` | `{sequence}` | pausar |
| `NEXT` | `{sequence}` | próximo item |
| `PREVIOUS` | `{sequence}` | item anterior |
| `RESTART` | `{sequence}` | reiniciar item/playlist conforme controlador |
| `QUEUE_CALL` | `{call: QueueCall}` | mostrar/falar chamada |
| `QUEUE_REPEAT` | `{call: QueueCall}` | repetir overlay/voz |
| `PUBLICATION_CHANGED` | `{revision, mediaChanged, mediaRevision}` | consultar/sincronizar publicação |

PLAY/PAUSE expiram após 60 s; PUBLICATION_CHANGED após 5 min; demais eventos atuais não expiram. Não dependa desses TTLs como API configurável.

### Ordenação, duplicação e cursor

Ordene por eventId e processe apenas IDs maiores que o cursor. Persistir o cursor depois da execução evita duplicação, mas uma queda pode ocorrer entre efeito e persistência: handlers precisam ser idempotentes. O Player oficial também mantém conjunto de IDs recentes e separa cursor por URL/display/player. Trocar associação invalida a lease antiga.

Avance/persista o cursor mesmo quando o evento falhar de forma terminal, enfileirando ACK `failed`; caso contrário um evento inválido bloquearia todos os posteriores. Não deixe sincronização de mídia bloquear fila ou reprodução.

### POST /api/player/v1/displays/{displayId}/events/{eventId}/ack

**Autenticação:** headers de vínculo. **Body:** `{"status":"executed"}` ou `{"status":"failed"}`.

**204:** aceito, inclusive repetição do ACK. **400 `INVALID_ACK`.** **404 `EVENT_NOT_FOUND`.** **403 `PLAYER_UNLINKED`.

ACK deve ser persistido localmente antes do envio e removido após 204/404. Reenvio é seguro. `actionId` identifica a ação do produtor; `eventId` identifica a entrega no canal.

### Dicionário ACK

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| eventId (rota) | inteiro | sim | Evento reconhecido | `1893456000000001` |
| status | enum | sim | `executed` ou `failed` | `executed` |

## Status e presença

### POST /api/player/v1/status

**Autenticação:** `X-Binding-Token`; o `playerId` está no body e precisa coincidir. **Body:**

```json
{"displayId":"a1b2c3d4e5f6","playerId":"player-ficticio-01","revision":7,"state":"ready","cacheBytes":34567,"playbackState":"playing","currentIndex":0,"controlSequence":8}
```

**204:** aceito. **400 `INVALID_REQUEST`.** **404 `DISPLAY_NOT_FOUND`.** **403 `PLAYER_UNLINKED`.

| Campo | Tipo | Obrigatório | Descrição | Exemplo |
|---|---|---:|---|---|
| displayId | string | sim | Tela vinculada | `a1b2c3d4e5f6` |
| playerId | string | sim | Player | `player-ficticio-01` |
| revision | inteiro/null | sim | Revisão ativa | `7` |
| state | enum | sim | `syncing`, `ready`, `error` | `ready` |
| message | string | não | Diagnóstico, truncado a 200 | `Sincronizado` |
| cacheBytes | número | não | Cache local | `34567` |
| playbackState | enum | não | `playing`, `paused` | `playing` |
| currentIndex | inteiro | não | Índice atual | `0` |
| controlSequence | inteiro | não | Última sequência aplicada | `8` |

Long-poll, ACK, manifesto e revisão também renovam presença em memória. O Painel considera canal recente (~45 s) ou status recente (~90 s) para a interface.

## Construindo seu próprio Player

1. Gere/persista um playerId estável com pelo menos 12 caracteres.
2. Obtenha serverUrl por mDNS ou configuração manual.
3. Pareie ou conecte; persista vínculo no armazenamento privado.
4. Busque revision; quando publicada/mudada, busque manifest.
5. Faça parse estrito de versão, orientação, playlist e descritores.
6. Resolva URL relativa contra serverUrl.
7. Reutilize arquivo somente se tamanho, MIME e SHA-256 correspondem.
8. Baixe para arquivo temporário, confira tamanho+hash e promova atomicamente.
9. Só depois persista/ative o índice completo. Mantenha anterior em qualquer falha.
10. Reproduza arquivo local, aplique duração/fit/transição/orientação/widgets.
11. Abra um long-poll único usando cursor persistido.
12. Execute eventos em ordem sem bloquear comandos por download.
13. Persista cursor e ACK; reenvie ACKs após falha.
14. Envie status sem permitir que falha de telemetria interrompa reprodução.
15. Offline, continue a última publicação validada. Na volta, retome eventos e revision.

O fluxo é independente de framework e pode ser implementado em Kotlin, Flutter/Dart, C#, Java, Python ou outra plataforma com HTTP, armazenamento seguro, SHA-256 e reprodução de mídia.

## Reconexão e erros

- Transporte/5xx: preserve vínculo/cache e tente novamente com backoff limitado.
- 204 no long-poll: conexão saudável; reabra imediatamente.
- 409 NOT_PUBLISHED: vínculo saudável, aguarde conteúdo.
- 403 PLAYER_UNLINKED: pare loops da associação e retorne ao vínculo.
- 404 DISPLAY_NOT_FOUND: tela foi removida; peça nova configuração.
- Manifesto incompatível/corrompido: mantenha publicação anterior e reporte `error`.
- Download/hash inválido: apague somente temporário; nunca a versão ativa.
- Evento duplicado: não repita efeito; ACK pode ser reenviado.
