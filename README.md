# Mesa virtual de RPG

Uma plataforma para jogar RPG de mesa com amigos, hospedada no meu laptop ou no meu PC (Ryzen 7600 e Radeon 7600). A primeira versão tem um tabuleiro compartilhado e rolagens de dados.

## Tabuleiro

O mapa ocupa o centro da tela, com tokens circulares posicionados sobre a imagem de fundo. Cada token representa um personagem ou objeto e pode usar uma imagem escolhida pelo mestre.

- O mestre escolhe o fundo e cria tokens de personagens e objetos sem um limite fixo de quantidade. Na biblioteca lateral dá para criar pastas, mover tokens entre elas e colocar ou retirar tokens do tabuleiro. Cada token entra no centro; arraste-o para a posição desejada.
- Na biblioteca, o mestre pode renomear as pastas que criou e excluir as que estiverem vazias. Para excluir uma pasta ocupada, mova os tokens pelo seletor de pasta. A pasta **Geral** é fixa.
- Os jogadores podem arrastar os tokens desbloqueados. A posição é enviada ao soltar e aparece para os demais em seguida. Com o teclado, selecione um token e use as setas.
- Só o mestre pode bloquear ou desbloquear cada token. O mestre pode mover qualquer token, inclusive os bloqueados.
- O mestre muda o **Tamanho** de cada token colocado, inclusive se estiver bloqueado. Todos veem a mudança. Ao retirar e recolocar, o tamanho volta a 100%.
- O fundo e os tokens aceitam PNG, JPEG e GIF de até 10 MiB, 8192 pixels por lado e 24 megapixels.

## Entrar e navegar

- O jogador entra com a senha do grupo e seu nome. No menu do topo, use **Alterar nome** para mudar o nome nas próximas rolagens. O mestre entra só com a senha.
- O menu do topo tem **Mesa**, **Dados** e **Sair**. O tema segue o sistema até você escolher **Tema claro** ou **Tema escuro**. A escolha fica salva no navegador e muda nas duas janelas.
- Toda a interface, incluindo os dados 3D e a bandeja, usa a [paleta oficial Flexoki](https://stephango.com/flexoki) nos dois temas. Imagens enviadas pelo mestre mantêm as cores originais.

## Dados

- No menu do topo, **Dados** abre os controles em outra janela (ou aba). Há d4, d6, d8, d10, d12, d20 e d100. A **Mesa** continua mostrando as rolagens públicas ao vivo.
- Escolha quantidades por tipo e clique em **Rolar** para jogar até 20 dados de uma vez. A bandeja 3D mostra os dados caindo e o resultado nas faces. Sem WebGL ou com movimento reduzido, o resultado continua legível em texto.
- A janela de dados mostra o histórico público completo com nome, combinação, valores individuais e soma. Ao abri-la ou recarregá-la, só as rolagens novas são animadas.
- Cada sessão de mestre tem seu próprio histórico privado. Ele continua disponível ao fechar ou recarregar a janela, expira com o fim da sessão ou reinício do servidor e não é gravado no disco.

## Base técnica

- **Go** no backend, responsável pelo estado compartilhado do tabuleiro e pelas regras de movimento e visibilidade.
- **[Wails v3 em modo servidor](https://wails.io/guides/server-build/)** para servir a aplicação no navegador, tanto para o mestre quanto para os jogadores.
- **Svelte, TypeScript e Vite** para construir a interface do tabuleiro e dos dados.
- **Docker** para rodar a aplicação em um único contêiner na máquina que hospeda a mesa. Mapas e dados da mesa ficam em armazenamento persistente.
- **Cloudflare Tunnel** para publicar a aplicação em um subdomínio do meu domínio, sem abrir uma porta no roteador.

## Estrutura do projeto

| Pasta | Responsabilidade |
| --- | --- |
| `main.go`, `api.go`, `sessions.go` | Entrada em modo servidor do Wails, rotas HTTP e sessões. |
| `internal/mesa/` | Estado persistente e regras da mesa em Go, com os testes ao lado do código. |
| `frontend/src/` | Interface em Svelte: tabuleiro, biblioteca do mestre e dados. |
| `Dockerfile`, `compose.yaml` | Compilam a interface e o servidor e rodam a mesa em um contêiner sem GUI. |

O Wails `v3.1.0` serve a interface e a API no mesmo endereço. O navegador consulta o estado a cada 750 ms e usa um cursor para pedir apenas as novas rolagens públicas.

## Iniciar no Docker

Use Docker com o plugin Compose 2.30 ou posterior.

1. Reutilize `${XDG_CONFIG_HOME:-$HOME/.config}/mesa-rpg/credenciais.env` se ele já existir. Para uma instalação nova, gere duas senhas aleatórias e guarde o arquivo fora do projeto. A aplicação exige senhas distintas de pelo menos 24 bytes e não tem senhas padrão. Compartilhe com o grupo só a senha de jogadores.

   ```bash
   config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/mesa-rpg"
   mkdir -p "$config_dir"
   (
     umask 077
     set -C
     {
       printf 'MESA_SENHA_MESTRE=%s\n' "$(openssl rand -hex 32)"
       printf 'MESA_SENHA_JOGADORES=%s\n' "$(openssl rand -hex 32)"
     } > "$config_dir/credenciais.env"
   )
   ```

2. Em uma máquina nova, crie o volume externo uma vez. Se `mesa-rpg-dados` já existe, o Compose usa o mesmo volume. Ao migrar de um contêiner manual, pare-o antes de iniciar o Compose e mantenha-o parado.

   ```bash
   docker volume create mesa-rpg-dados
   ```

3. Na raiz do projeto, inicie a mesa. Use o mesmo comando para aplicar atualizações.

   ```bash
   docker compose up -d --build
   ```

4. Abra [http://localhost:8081](http://localhost:8081). Use uma janela privativa para entrar com o outro papel no mesmo navegador. O servidor responde em `/health`; `docker compose logs mesa` mostra erros de inicialização.

### Desenvolver com Compose Watch

```bash
docker compose up --watch
```

O Watch recompila a imagem e recria o contêiner quando você salva mudanças no Go, no frontend ou em arquivos do build. Cada recriação reinicia o servidor e expira as sessões; o volume mantém a mesa. Documentação Markdown e os caminhos de `.dockerignore`, como `dados/`, `frontend/dist/` e `frontend/node_modules/`, ficam fora do monitoramento. Para aplicar alterações em `compose.yaml`, encerre e execute o comando novamente.

## Rodar localmente sem Docker

Com Go 1.26 ou posterior e Node.js 24, carregue as credenciais do passo 1 e rode na raiz:

```bash
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/mesa-rpg"
set -a
. "$config_dir/credenciais.env"
set +a
npm --prefix frontend ci
npm --prefix frontend run build
CGO_ENABLED=0 go run -tags server .
```

Abra `http://localhost:8080`. `WAILS_SERVER_PORT` muda a porta local. `MESA_FRONTEND_DIR` pode apontar para outra saída do Vite, e `MESA_DATA_DIR` escolhe onde gravar a mesa. Por padrão os dados ficam em `${XDG_CONFIG_HOME:-$HOME/.config}/mesa-rpg/dados` no Linux. As sessões duram 12 horas e terminam quando o servidor reinicia.

## Apontar o Cloudflare Tunnel existente

Se `cloudflared` roda no host da mesa, o destino do túnel é `http://127.0.0.1:8081`. No [painel da Cloudflare](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/#2a-publish-an-application), abra **Networking → Tunnels**, selecione o túnel existente e adicione uma rota **Published application** com o subdomínio escolhido e esse destino como **Service URL**. Use o subdomínio inteiro para a mesa, pois a página usa as rotas `/api/` e `/assets/`.

Se o conector roda em outro projeto Compose, suba a mesa primeiro para criar a rede `mesa-rpg_default`. No Compose do conector, declare essa rede como externa e acrescente-a às redes que o serviço `cloudflared` já usa. Se ele usava apenas a rede padrão, mantenha `default` na lista:

```yaml
services:
  cloudflared:
    networks:
      - default
      - mesa-rpg

networks:
  mesa-rpg:
    external: true
    name: mesa-rpg_default
```

Nesse caso, use `http://mesa:8080` como destino. Passe ao grupo a URL pública com HTTPS e mantenha `/api/*` fora de regras de cache da Cloudflare. Nenhuma rota foi criada ou testada num domínio real.

## Persistência e backup

O volume `mesa-rpg-dados` guarda `mesa.json` e `imagens/`. Use um servidor por volume. O Go serializa as escritas e substitui o JSON por renomeação atômica. Trocar o fundo mantém a imagem antiga no diretório de dados. Para mapear uma pasta em vez de usar o volume, dê permissão de escrita ao UID/GID `65532:65532` usado no contêiner.

Para copiar o estado e as imagens juntos, pare a mesa durante o backup. Rode os comandos na raiz do projeto; se usa outro volume, ajuste o nome no comando de cópia:

```bash
docker compose stop
mkdir -p "$HOME/backups/mesa-rpg"
(
  umask 077
  docker run --rm --mount type=volume,src=mesa-rpg-dados,dst=/dados,readonly alpine:3.23 tar -C /dados -czf - . > "$HOME/backups/mesa-rpg/mesa-$(date +%F-%H%M%S).tar.gz"
)
docker compose start
```

Para restaurar, extraia o arquivo num volume novo e vazio:

```bash
backup="/caminho/para/mesa-AAAA-MM-DD-HHMMSS.tar.gz"
docker volume create mesa-rpg-restaurado
docker run --rm -i --mount type=volume,src=mesa-rpg-restaurado,dst=/dados alpine:3.23 sh -c 'tar -C /dados -xzf - && chown -R 65532:65532 /dados' < "$backup"
```

Pare a mesa com `docker compose stop`, troque `volumes.dados.name` em `compose.yaml` para `mesa-rpg-restaurado` e inicie com `docker compose up -d --build`. O volume anterior continua disponível.

Sem Docker, pare o servidor e arquive todo o `MESA_DATA_DIR`. Guarde as credenciais separadamente.

## Verificações

```bash
CGO_ENABLED=0 go test -tags server ./...
CGO_ENABLED=0 go vet -tags server ./...
CGO_ENABLED=0 go build -tags server .
go test -race -tags 'server purego' ./...
npm --prefix frontend run check
npm --prefix frontend run build
```

O fluxo foi conferido no Chromium contra o binário local e o contêiner, com um jogador e duas sessões de mestre. O jogador não recebeu as rolagens privadas; duas rolagens públicas recebidas na mesma consulta foram animadas em sequência. Um segundo contêiner reabriu a mesa a partir do armazenamento externo e recuperou o fundo, o token movido e bloqueado e as duas rolagens públicas.

ponytail: JSON local e histórico público mantido para uma mesa; cada escrita regrava o arquivo; reavalie se o histórico ou a frequência de gravação começar a afetar o jogo.

As instruções para trabalhar no projeto estão em [AGENTS.md](AGENTS.md).
