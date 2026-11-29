# Documentação Oficial — Painel Digital

## 1. Introdução

O Painel Digital administra telas e publica conteúdo para Players Android na mesma rede local. Uma instalação possui uma biblioteca de mídia, telas independentes, rascunhos, publicações e vínculos com Players.

Esta versão foi desenhada para **LAN confiável**. As APIs administrativas não possuem login. Não exponha a porta 3000 diretamente à Internet, não faça port forwarding indiscriminado e consulte `SECURITY.md` antes de qualquer acesso externo.

## 2. Requisitos

- Node.js 20.9+ e npm 10+.
- Windows 10/11, macOS ou Linux com acesso de escrita à pasta do projeto.
- Navegador moderno.
- Android na mesma LAN para descoberta/pareamento.
- Para uso normal, instale diretamente `APLICATIVO PRONTO/Painel Digital Player.apk`; ferramentas Android não são necessárias.
- Somente para modificar/recompilar o Player: JDK 17, Android Studio e Android SDK.

O Painel usa a porta 3000 por padrão. Mídias e estado ficam no disco local; dimensione espaço conforme seus vídeos.

## 3. Instalação e primeira execução

Windows: execute `install.bat`. macOS/Linux: execute `chmod +x install.sh && ./install.sh`. Os scripts verificam Node/npm, usam `npm ci`, criam storage somente se ainda não existir e geram o build de produção do Painel.

Uso normal no Windows: execute `INICIAR_PAINEL.bat`. No macOS/Linux:

```bash
cd painel
npm start
```

Somente para desenvolvimento:

```bash
cd painel
npm run dev
```

Abra `http://localhost:3000`. O servidor escuta em todas as interfaces por padrão. Para outro dispositivo, descubra o IPv4 do computador e abra `http://IP:3000`.

Na primeira instalação, a página deve mostrar zero telas e a biblioteca deve estar vazia. `npm run storage:init` é idempotente: cria o estado quando ausente e preserva um estado válido existente.

## 4. Configuração

O Painel funciona sem `.env`. Copie `painel/.env.example` para `painel/.env.local` apenas se precisar alterar:

| Variável | Obrigatória | Padrão | Finalidade |
|---|---:|---|---|
| `PAINEL_HOST` | Não | `0.0.0.0` | Interface de escuta. Use `127.0.0.1` para impedir acesso LAN. |
| `PORT` | Não | `3000` | Porta HTTP e porta anunciada por descoberta. |
| `PAINEL_STORAGE_DIR` | Não | `painel/storage` | Diretório gravável de estado e mídia. |

Não coloque tokens, keystores ou senhas no `.env`. Duas instâncias não devem compartilhar o mesmo `PAINEL_STORAGE_DIR`.

## 5. Conceitos do Painel

### Biblioteca e mídias

A biblioteca aceita JPEG, PNG, WebP, GIF e MP4. O servidor valida a assinatura do arquivo, MIME, limite de tamanho, calcula SHA-256 e armazena o nome físico pelo ID. Imagens, GIFs e vídeos podem ser reutilizados em várias telas. Uma mídia referenciada por publicação não pode ser removida.

Limites atuais: 25 MiB para imagem/GIF e 200 MiB para MP4 na biblioteca principal. O vídeo precisa ser MP4. O browser e o aparelho ainda precisam possuir codecs compatíveis com o arquivo.

### Telas e finalidade

Cada tela possui nome, orientação, finalidade, rascunho, publicação, controle, fila e no máximo um vínculo de Player. Finalidades reais:

- `content`: playlist de mídia obrigatória ao publicar.
- `queue`: operação de chamada/fila.
- `notice`: tela de aviso.

### Rascunho e publicação

Editar altera o rascunho. O Player recebe somente a publicação. Use **Aplicar/Publicar** para criar uma nova `revision`. `mediaRevision` muda apenas quando o conjunto/identidade de mídias muda; alterações editoriais podem sincronizar sem novo download.

### Playlist

Adicione mídias, ordene os itens e configure:

- duração de 1 a 3600 segundos para imagens/GIFs; vídeos seguem até o fim;
- `contain`, que preserva tudo com possíveis margens, ou `cover`, que preenche e pode recortar;
- transição `none`, `fade`, `slide-left` ou `slide-right`;
- duração de transição 300, 500 ou 1000 ms.

A playlist repete continuamente (`loop: true`). A publicação de conteúdo exige pelo menos uma mídia.

### Orientação

São suportadas `landscape`, `portrait`, `landscape-inverted` e `portrait-inverted`. O Player aplica a orientação pelo módulo Android. Use a variante invertida quando a montagem física estiver girada em 180 graus. Se a proporção da mídia não combina, escolha `contain` ou prepare o arquivo na proporção correta.

### Layouts, regiões e widgets

Layouts existentes: tela cheia, barra lateral, barra inferior, dividido, fila e aviso. As regiões disponíveis no contrato são principal, lateral, inferior, secundária e sobreposição.

Widgets reais:

- texto: conteúdo, tamanho, alinhamento, peso e contraste;
- relógio: formato 12h/24h, tamanho e posição;
- data: tamanho e posição;
- QR Code: `content` contém o valor/URL;
- aviso: texto configurado;
- faixa/ticker: conteúdo, velocidade e posição.

O Player calcula relógio e data localmente. Confirme data, hora e fuso no Android.

### Avisos

O aviso possui título, mensagem, imagem opcional, valor de QR opcional, opção de data/hora e template `centered` ou `editorial`. A imagem é publicada como mídia com tamanho e SHA-256 e entra no cache offline.

### Identidade e logo

Cada tela pode receber cor primária, cor de apoio, fonte (`system`, `humanist`, `rounded`), aparência clara/escura e logo opcional. O logo é uma mídia validada e cacheada. A identidade da tela é independente do tema da interface administrativa.

### Fila e chamadas

Modos: somente senha, senha+destino, nome, nome+destino e completo. A configuração inclui prefixo de até quatro caracteres, sequência, limite de histórico, voz, opção ausente, tempo de overlay e destino opcional/obrigatório.

Uma chamada pode informar senha, nome e destino. Em avanço automático, o Painel gera a senha com número de três dígitos (`A001`, por exemplo; no modo somente senha, `001`). O Player recebe `QUEUE_CALL`, mostra a chamada pelo número de segundos de overlay e usa voz quando `voiceEnabled` está ativo. Repetir emite `QUEUE_REPEAT`. Estados operacionais: chamada, em atendimento, concluída e ausente. O histórico é limitado entre 1 e 10 itens.

### Controles de reprodução

Os controles reais são reproduzir, pausar, próximo, anterior e reiniciar. Eles são enviados pelo canal de eventos, têm `actionId` idempotente e recebem ACK. Um comando expirado de play/pause não deve interromper uma sessão muito tempo depois; eventos operacionais de fila permanecem pendentes.

## 6. Player e conexão

### Descoberta automática

O Painel anuncia `_paineldigital._tcp` via mDNS/DNS-SD com `protocol=1`. O Player procura o serviço, chama `/api/pairing/request`, exibe código de seis dígitos e consulta o status. No Painel, selecione o dispositivo pendente e vincule-o a uma tela existente ou nova.

mDNS pode ser bloqueado por Wi-Fi corporativo, rede de convidados, isolamento de clientes, VLAN ou firewall. Nesse caso, use conexão manual.

### Conexão manual

Informe `http://IP_DO_PAINEL:3000` e o displayId mostrado no Painel. Endereços IP/localhost/host com porta recebem HTTP por padrão; domínios sem porta recebem HTTPS. Use essa operação somente em LAN confiável. A substituição de Player desconecta o vínculo anterior.

### Pareamento e autenticação

O pedido de pareamento dura 15 minutos. Após o claim, o Painel gera um binding token aleatório e associa exatamente um playerId à tela. O Player persiste URL, displayId, nome e token em AsyncStorage. Manifesto, revisão, eventos, ACK, status e desconexão usam headers `X-Player-Id` e `X-Binding-Token`.

Nunca copie um binding token para documentação ou suporte. Desvincular no Painel invalida o Player.

## 7. Sincronização, cache e offline

O Player consulta revisão/manifesto, valida o contrato, compara `revision` e `mediaRevision`, baixa somente conteúdo necessário, confere tamanho e SHA-256 e só ativa a nova publicação quando tudo foi preparado. Arquivos temporários incompletos não substituem cache válido.

O índice da publicação ativa e as mídias ficam no armazenamento privado do aplicativo. Se a rede cair após uma sincronização, a publicação anterior continua reproduzindo. Controles e novas publicações exigem reconexão. Limpar cache remove publicação/mídias baixadas, mas preserva o vínculo.

Na reconexão, o Player retoma long-poll, envia ACKs pendentes, consulta revisões e sincroniza. Falhas de transporte usam backoff; timeout normal do long-poll não significa offline.

## 8. Eventos, presença e status

O canal mantém uma requisição long-poll de até 25 segundos. `eventId` cresce por tela; o Player persiste cursor, executa eventos em ordem e não repete eventos já vistos. O ACK informa `executed` ou `failed`. ACKs são guardados localmente e reenviados.

O Player envia status `syncing`, `ready` ou `error`, revisão ativa, cache, playback, índice e sequência de controle. O Painel considera comunicação recente/status para mostrar presença. Consulte `PLAYER_PROTOCOL.md` para o contrato completo.

## 9. Atualização e backup

Antes de atualizar código, pare o Painel e faça backup de `painel/storage`. Instale dependências com `npm ci`, rode `npm run build` e inicie novamente. Nunca substitua o storage por templates vazios durante atualização. Restaure backup com o serviço parado.

O gerador comercial não copia o storage de quem empacota; ele sintetiza um storage vazio. Isso não é ferramenta de migração nem backup.

## 10. Personalização e desenvolvimento

Alterações de cores, logos e conteúdo por tela são feitas na interface. Branding do produto, ícone Android, package/applicationId e funcionalidades exigem editar código/configuração. Leia `CUSTOMIZATION.md` e `DEVELOPER_GUIDE.md` antes de alterar identificadores Android.

Comandos de qualidade:

```bash
cd painel
npm run lint
npm run build
npm run test:functional
npm run test:action-id
npm run test:events
npm run test:preview

cd ../player
npm run typecheck
npm run test:boot
npm run test:connection
npm run test:polling
npm run test:realtime
npm run test:tv
npm run test:performance
```

## 11. Estrutura e dados

- `painel/app`: páginas e rotas API.
- `painel/lib`: storage, tipos, eventos, outbox, identidade e descoberta.
- `painel/storage`: **runtime privado**, nunca publique.
- `player/App.tsx`: fluxo/telas/reprodução.
- `player/src`: protocolo, cache, conexão, descoberta e políticas.
- `player/android`: projeto nativo compilável.
- `docs`: documentação do produto.

## 12. Solução de problemas

Consulte `TROUBLESHOOTING.md`. A ordem mais eficiente é: verificar Node, confirmar que o Painel responde localmente, conferir IP/porta, testar o endereço pelo navegador do Android, verificar firewall/isolamento Wi-Fi, então revisar vínculo e publicação.
