# Segurança e modelo de implantação

## Uso previsto

O Painel Digital atual é software local para uma **rede LAN confiável**. O servidor escuta em `0.0.0.0` por padrão para que TVs e Players da rede consigam acessá-lo.

As telas e rotas administrativas do Painel (criação e exclusão de telas, biblioteca, publicação, pareamento, fila e controles) **pedem a senha do painel** quando acessadas de outro aparelho. No próprio computador do servidor (`localhost`, sem proxy na frente) elas abrem direto. A senha vem de `PAINEL_SENHA` ou é gerada no primeiro início e guardada em `storage/senha-do-painel.txt`; a sessão dura 12 horas e o login bloqueia depois de 10 tentativas erradas em 15 minutos. Atrás de proxy (nginx, Caddy, túnel) o pedido sempre pede senha, mesmo vindo do próprio computador.

O `bindingToken` autentica o Player em endpoints de manifesto, revisão, eventos, ACK e status, que continuam sem senha (assim como descoberta e pedido de pareamento). Isso não transforma o Painel em um serviço público.

## Regras de implantação

- Não exponha a porta do Painel diretamente à Internet.
- Não faça port forwarding indiscriminado da porta 3000 no roteador.
- Use conexão manual e a opção de substituir vínculo somente em ambiente confiável.
- Restrinja a porta no firewall à rede local necessária.
- Se precisar de acesso remoto, prefira VPN. Alternativamente, use reverse proxy com HTTPS e autenticação, segmentação de rede e controles apropriados.
- Uma publicação realmente pública exige hardening específico e revisão de segurança; isso não faz parte da configuração atual.

## Tokens e dados locais

O Painel armazena binding tokens e estado operacional dentro de `painel/storage`. Proteja essa pasta com as permissões do sistema operacional, não a publique e inclua-a em backups somente se os backups também forem protegidos.

O Player mantém vínculo, cursor de eventos e cache no armazenamento privado do aplicativo Android. Desinstalar/limpar os dados do aplicativo remove essa associação local.

## Assinatura Android

O pacote comercial não inclui keystore, `.jks`, `local.properties`, senha ou credencial de loja. Gere sua própria chave e mantenha senhas fora do projeto. Consulte `docs/DEVELOPER_GUIDE.md`.

## Relato e manutenção

Ao personalizar o sistema, revise especialmente autenticação, uploads, exposição da rede, armazenamento de tokens e permissões Android. Não inclua segredos em `.env`, `gradle.properties` versionado ou scripts de build.

## Dependências conhecidas

Em 05/12/2026 o Painel foi atualizado para Next.js 16.5.0 e `npm audit --omit=dev` reportou zero vulnerabilidades. No Player, o npm reportou 16 avisos transitivos do toolchain Expo/Metro (7 moderados e 9 altos, nenhum crítico); a correção oferecida exige migração principal do Expo. Esses pacotes são usados principalmente na preparação/bundle do aplicativo, mas continuam sendo dependências instaladas. Não execute `npm audit fix --force` sem testar: ele pode trocar a versão principal e quebrar o projeto nativo. Planeje a migração do Expo como manutenção técnica e faça builds somente com projetos/arquivos confiáveis.
