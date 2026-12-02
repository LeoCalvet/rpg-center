# Mesa virtual de RPG

Uma plataforma para jogar RPG de mesa com amigos, hospedada no meu laptop ou no meu PC (Ryzen 7600 e Radeon 7600). A mesma instância pode hospedar várias mesas, cada uma com seu tabuleiro, sua biblioteca e suas rolagens.

## Tabuleiro

O mapa ocupa o centro da tela, com tokens circulares posicionados sobre a imagem de fundo. Cada token representa um personagem ou objeto e pode usar uma imagem escolhida pelo mestre.

- O mestre escolhe o fundo e cria tokens de personagens e objetos sem um limite fixo de quantidade. Na biblioteca abaixo do tabuleiro dá para criar pastas, mover tokens entre elas e colocar ou retirar tokens do tabuleiro. Cada token entra no centro; arraste-o para a posição desejada.
- Na biblioteca, o mestre pode renomear as pastas que criou e excluir as que estiverem vazias. Para excluir uma pasta ocupada, mova os tokens pelo seletor de pasta. A pasta **Geral** é fixa.
- Os jogadores podem arrastar os tokens desbloqueados. A posição é enviada ao soltar e aparece para os demais em seguida. Com o teclado, selecione um token e use as setas.
- Só o mestre pode bloquear ou desbloquear cada token. O mestre pode mover qualquer token, inclusive os bloqueados.
- O mestre muda o **Tamanho** de cada token colocado, inclusive se estiver bloqueado. Todos veem a mudança. Ao retirar e recolocar, o tamanho volta a 100%.
- Use **−** e **+** acima do tabuleiro para ajustar o zoom da sua vista. Arraste o fundo para navegar pelo mapa. Clique na porcentagem para voltar a 100%.
- O fundo e os tokens aceitam PNG, JPEG e GIF de até 10 MiB, 8192 pixels por lado e 24 megapixels.

## Entrar e navegar

- Entre com o código privado daquela mesa. Quem joga também informa o nome de exibição. Dois jogadores podem usar o mesmo nome: cada um entra com seu próprio código. No menu do topo, use **Alterar nome** para mudar o nome na sessão e nas próximas rolagens. As anteriores conservam o nome original.
- Há uma mesa ativa por perfil de navegador. Para trocar, use **Sair** e entre com o código da outra mesa. Perfis ou navegadores distintos podem entrar em mesas diferentes ao mesmo tempo.
- A barra superior tem **Mesa** (`/mesa`) e **Dados** (`/dados`), que abrem na mesma aba. Use o menu do seu nome para sair ou mudar o tema. O tema segue o sistema até você escolher **Tema claro** ou **Tema escuro**. A escolha fica salva no navegador.
- Toda a interface, incluindo os dados 3D, usa a [paleta oficial Flexoki](https://stephango.com/flexoki) nos dois temas. Imagens enviadas pelo mestre mantêm as cores originais.

## Dados

- Na barra superior, **Dados** abre a tela de rolagem pública e mostra as rolagens ao vivo. A tela **Mesa** fica dedicada ao tabuleiro.
- Clique nos símbolos de d4, d6, d8, d10, d12, d20 ou d100 para adicionar até 20 dados à rolagem. Para remover um dado, clique em **−** ou no próprio dado flutuante.
- Clique em **Rolar** para lançar os dados sobre uma superfície quadriculada própria. O mapa fica na tela **Mesa**. A câmera acompanha o lançamento e termina com uma vista de cima para mostrar as faces. Sem WebGL ou com movimento reduzido, o resultado continua legível em texto.
- O botão **Histórico** mostra as rolagens públicas com nome, combinação, valores individuais e soma. Ao abrir ou recarregar a tela, só as rolagens novas são animadas.
- **Dados privados** abre na mesma aba, só para o mestre. O histórico privado pertence à sessão que fez as rolagens, expira com o fim da sessão ou reinício do servidor e não é gravado no disco.
- Com **Assimilação** ativo, a opção **Assimilação** em **Dados** permite rolar d6, d10 e d12 com faces de Sucesso, Adaptação e Pressão. A mesa vê o lançamento e o histórico bruto. Quem rolou escolhe os dados mantidos e pode ajustar os símbolos manualmente; essa seleção fica no próprio navegador.

## Sistema de RPG e fichas

- Em **Configurações → Sistema de RPG**, o mestre escolhe o sistema ativo da mesa: **Assimilação** (padrão) ou **Genérico**. Voltar para um sistema recupera suas fichas. Os dados numéricos ficam disponíveis nos dois modos.
- Cada sistema tem uma cor de destaque Flexoki salva na mesa. O azul é o padrão. Claro e escuro continuam sendo preferências individuais. Em Assimilação, o mestre também pode definir o equilíbrio inicial do Cabo de Guerra e as permissões de equipamentos extras.
- Com **Assimilação** ativo, cada jogador cria sua ficha pelo link **Ficha**, com o mesmo código individual da mesa. É possível salvar rascunhos e retomar a criação. Com a ficha concluída, **Preparar teste** abre Dados com uma sugestão editável. Registre manualmente as mutações iniciais e combine os Propósitos Coletivos com o grupo.
- O mestre tem uma biblioteca em **Ficha**. Pode criar personagens, abrir fichas dos jogadores, organizar cartões em pastas e incluir um retrato opcional. A biblioteca de fichas tem pastas próprias, separadas das pastas de tokens.
- No modo **Genérico**, **Ficha** é exclusiva do mestre. Os módulos podem ser reorganizados, recolhidos, ampliados ou estreitados, com campos de texto e categorias.

## Chamada

- A chamada e seu chat são exclusivos de sessões de mestre. Abra **Chamada** no menu do seu nome e clique em **Entrar na chamada**. Microfone e câmera começam desligados. Na grade, o contorno destaca quem está falando; os cartões indicam o estado de cada dispositivo.
- A câmera captura em até 320 × 240 pixels e até 8 quadros por segundo. Quando o navegador aceita o ajuste, o teto de vídeo é de 120 kbit/s por conexão com outro participante. A banda total varia com o número de participantes, o áudio, a rede e o overhead dos protocolos.
- O mestre pode silenciar o microfone ou desligar a câmera de outro participante. A pessoa continua ouvindo e pode religar os próprios dispositivos a qualquer momento.
- O chat só envia mensagens a quem está na chamada daquela mesa naquele momento. Ele não é gravado nem recuperado ao sair e entrar novamente.
- Ao navegar para **Mesa** ou **Dados** na mesma aba, a chamada continua ativa. Abra **Chamada** no menu do seu nome para voltar à grade e ao chat. Recarregar ou fechar a aba encerra a conexão.
- Câmera e microfone precisam de HTTPS ou `localhost`. O servidor usa WebSocket para a sinalização e WebRTC entre os navegadores para áudio e vídeo. A configuração padrão usa apenas STUN. Em redes que exigem um relay TURN, o áudio e o vídeo podem não conectar com esse padrão. `MESA_ICE_SERVERS`, no ambiente do servidor ou do Docker Compose, recebe uma lista JSON de servidores ICE. Exemplo: `[{"urls":["stun:stun.l.google.com:19302"]},{"urls":["turns:turn.exemplo.com:5349"],"username":"mesa","credential":"…"}]`. Para usar um relay, são necessárias credenciais próprias.
- Reduzir o vídeo diminui o tráfego, mas não impede cobrança se o TURN da Cloudflare estiver em uso. A [Cloudflare cobra US$ 0,05 por GB de saída](https://developers.cloudflare.com/realtime/sfu/platform/pricing/) acima de 1.000 GB por mês, franquia compartilhada entre TURN e SFU. O volume medido inclui o [overhead do TURN](https://developers.cloudflare.com/realtime/turn/faq/).

## Base técnica

- **Go** no backend, responsável pelo estado compartilhado do tabuleiro e pelas regras de movimento e visibilidade.
- **[Wails v3 em modo servidor](https://wails.io/guides/server-build/)** para servir a aplicação no navegador, tanto para o mestre quanto para os jogadores.
- **Svelte, TypeScript e Vite** para construir a interface do tabuleiro e dos dados.
- **Docker** para rodar a aplicação em um único contêiner na máquina que hospeda a mesa. Mapas e dados da mesa ficam em armazenamento persistente.
- **Cloudflare Tunnel** para publicar a aplicação em um subdomínio do meu domínio, sem abrir uma porta no roteador.

## Estrutura do projeto

| Pasta | Responsabilidade |
| --- | --- |
| `main.go`, `admin.go`, `api.go`, `sessions.go` | Entrada do binário, comandos locais, rotas HTTP e sessões. |
| `internal/mesa/` | Estado persistente e regras da mesa em Go, com os testes ao lado do código. |
| `frontend/src/` | Interface em Svelte: tabuleiro, biblioteca do mestre e dados. |
| `Dockerfile`, `compose.yaml` | Compilam a interface e o servidor e rodam a mesa em um contêiner sem GUI. |

O Wails `v3.1.0` serve a interface e a API no mesmo endereço. O navegador consulta o estado a cada 750 ms e usa um cursor para pedir apenas as novas rolagens públicas.

## Iniciar no Docker

Use Docker com o plugin Compose 2.30 ou posterior. Se o volume já tem uma mesa da versão anterior, faça o [backup](#persistência-e-backup) antes de atualizá-la e siga [Registrar a mesa legada](#registrar-a-mesa-legada).

1. Em uma máquina nova, crie o volume externo uma vez. Se `mesa-rpg-dados` já existe, o Compose usa o mesmo volume. Ao migrar de um contêiner manual, pare-o antes de iniciar o Compose e mantenha-o parado.

   ```bash
   docker volume create mesa-rpg-dados
   ```

2. Na raiz do projeto, inicie o servidor. Use o mesmo comando para aplicar atualizações.

   ```bash
   docker compose up -d --build
   ```

3. Crie uma mesa e emita um código para cada jogador como descrito abaixo. Abra [http://localhost:8081](http://localhost:8081). O servidor responde em `/health`; `docker compose logs mesa` mostra erros de inicialização.

### Administrar mesas e códigos

Execute os comandos na máquina que hospeda a mesa. Use referências com até 64 caracteres: letras minúsculas sem acento, algarismos e hífens, começando com letra ou algarismo. A referência `mestre` é reservada ao mestre em cada mesa. Uma referência como `convite-1` identifica um jogador no registro local e pode ser usada com qualquer nome de exibição.

```bash
docker compose exec mesa /mesa-rpg mesa criar vale
docker compose exec mesa /mesa-rpg codigo emitir vale convite-1
docker compose exec mesa /mesa-rpg codigo emitir vale convite-2
docker compose exec mesa /mesa-rpg mesa listar
```

`mesa criar` imprime o código de mestre. `codigo emitir` imprime um código por execução. Copie cada código nessa hora e entregue-o em privado à pessoa que vai usá-lo. Os códigos são reutilizáveis e a listagem mostra só as referências e sua situação. Use o formulário para entrar; o código não faz parte do endereço da mesa.

Para cortar um acesso, revogue a referência. As sessões abertas com aquele código perdem acesso na próxima requisição. Se precisar, emita outro código para a mesma referência depois de revogá-la. O tabuleiro, as rolagens e os demais códigos são preservados.

```bash
docker compose exec mesa /mesa-rpg codigo revogar vale convite-1
docker compose exec mesa /mesa-rpg codigo emitir vale convite-1
```

Use `mestre` no lugar de `convite-1` para revogar ou reemitir o código de mestre.

### Registrar a mesa legada

1. Faça o [backup do volume](#persistência-e-backup) e inicie o servidor atualizado no mesmo volume.
2. Registre a mesa antiga com uma referência que ainda não existe. O comando imprime seu novo código de mestre.

   ```bash
   docker compose exec mesa /mesa-rpg mesa importar campanha-antiga
   ```

3. Emita os códigos de jogador para `campanha-antiga`. O registro aponta para os arquivos `mesa.json` e `imagens/` já existentes na raiz do volume. A operação não copia nem regrava esses arquivos e só pode ser feita uma vez por volume. As antigas senhas e o `credenciais.env` deixaram de ser usados; o arquivo que estiver no host pode ficar onde está.

### Desenvolver com Compose Watch

```bash
docker compose up --watch
```

O Watch recompila a imagem e recria o contêiner quando você salva mudanças no Go, no frontend ou em arquivos do build. Cada recriação reinicia o servidor e expira as sessões; o volume mantém as mesas e o registro dos acessos. Documentação Markdown e os caminhos de `.dockerignore`, como `dados/`, `frontend/dist/` e `frontend/node_modules/`, ficam fora do monitoramento. Para aplicar alterações em `compose.yaml`, encerre e execute o comando novamente.

## Rodar localmente sem Docker

Com Go 1.26 ou posterior e Node.js 24, rode na raiz:

```bash
npm --prefix frontend ci
npm --prefix frontend run build
CGO_ENABLED=0 go build -tags server -o mesa-rpg .
./mesa-rpg
```

Em outro terminal, rode os mesmos subcomandos diretamente no binário:

```bash
./mesa-rpg mesa criar vale
./mesa-rpg codigo emitir vale convite-1
./mesa-rpg mesa listar
./mesa-rpg codigo revogar vale convite-1
```

Para registrar uma mesa legada, a operação equivalente é `./mesa-rpg mesa importar campanha-antiga`. Faça o backup antes.

Abra `http://localhost:8080`. `WAILS_SERVER_PORT` muda a porta local. `MESA_FRONTEND_DIR` pode apontar para outra saída do Vite. Se definir `MESA_DATA_DIR`, use o mesmo valor no servidor e nos comandos administrativos. Por padrão, no Linux os dados ficam em `${XDG_CONFIG_HOME:-$HOME/.config}/mesa-rpg/dados`. As sessões duram até 12 horas e terminam quando o servidor reinicia.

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

Nesse caso, use `http://mesa:8080` como destino. Passe ao grupo a URL pública com HTTPS e mantenha `/api/*` fora de regras de cache da Cloudflare.

## Persistência e backup

O volume `mesa-rpg-dados` guarda `acessos.json` com as referências e os digests e, para cada mesa nova, `mesas/<referência>/mesa.json` e `mesas/<referência>/imagens/`. A mesa legada registrada usa `mesa.json` e `imagens/` na raiz. Use um servidor por volume, em armazenamento local que suporte `flock`. O servidor é o único que grava o estado das mesas. Os comandos locais serializam as mudanças no registro de acessos e o substituem por renomeação atômica. Trocar o fundo mantém a imagem antiga no diretório de dados. Para mapear uma pasta em vez de usar o volume, dê permissão de escrita ao UID/GID `65532:65532` usado no contêiner.

Para copiar o estado e as imagens juntos, pare o servidor e espere o backup terminar antes de administrar códigos. Rode os comandos na raiz do projeto; se usa outro volume, ajuste o nome no comando de cópia:

```bash
docker compose stop
mkdir -p "$HOME/backups/mesa-rpg"
(umask 077; docker run --rm --mount type=volume,src=mesa-rpg-dados,dst=/dados,readonly alpine:3.23 tar -C /dados -czf - . > "$HOME/backups/mesa-rpg/mesa-$(date +%F-%H%M%S).tar.gz")
docker compose start
```

Para restaurar, extraia o arquivo num volume novo e vazio:

```bash
backup="/caminho/para/mesa-AAAA-MM-DD-HHMMSS.tar.gz"
docker volume create mesa-rpg-restaurado
docker run --rm -i --mount type=volume,src=mesa-rpg-restaurado,dst=/dados alpine:3.23 sh -c 'tar -C /dados -xzf - && chown -R 65532:65532 /dados' < "$backup"
```

Pare a mesa com `docker compose stop`, troque `volumes.dados.name` em `compose.yaml` para `mesa-rpg-restaurado` e inicie com `docker compose up -d --build`. O volume anterior continua disponível.

Sem Docker, pare o servidor e arquive todo o `MESA_DATA_DIR`. O backup inclui os digests; os códigos em texto não podem ser recuperados do volume.

## Trocar o computador que hospeda a mesa

A aplicação e os dados ficam no seu computador. Você pode trocar de máquina sem contratar hospedagem na nuvem.

1. No computador novo, instale o Docker com o plugin Compose 2.30 ou posterior e clone este repositório. Rode os comandos na raiz do projeto. Só recrie o `.env` se precisar de alguma configuração local, como `MESA_ICE_SERVERS`. Mantenha os tokens do túnel e os códigos de acesso fora do Git.
2. Prepare um volume novo e vazio. Use o nome padrão `mesa-rpg-dados` se estiver livre, assim o Compose já aponta para ele. Se estiver ocupado, escolha outro nome e ajuste `volumes.dados.name` no `compose.yaml` local.
   - Para começar do zero, use o comando de criação do volume em [Iniciar no Docker](#iniciar-no-docker).
   - Para levar as mesas existentes, pare a aplicação no computador antigo e copie o volume inteiro com os comandos de [Persistência e backup](#persistência-e-backup). Pule o `docker compose start`: mantenha a aplicação antiga parada e não administre códigos ali depois da cópia. Transfira o arquivo para o computador novo e siga os comandos de restauração, usando o nome escolhido no lugar de `mesa-rpg-restaurado`.

   O backup leva as mesas, as imagens, o histórico público de rolagens, as fichas e os digests do registro de acessos. Os códigos existentes continuam válidos, mas as sessões expiram e todos precisam entrar de novo.

3. Inicie a aplicação como em [Iniciar no Docker](#iniciar-no-docker) e, no computador novo, confira se `/health` responde:

   ```bash
   curl -f http://127.0.0.1:8081/health
   ```

   Abra `http://localhost:8081` e entre com um código existente. Se começou do zero, [crie a mesa e emita os códigos](#administrar-mesas-e-códigos) antes de testar o login.
4. Para manter `https://rpg.calvet.dev.br`, instale o conector `cloudflared` no computador novo. Siga [Apontar o Cloudflare Tunnel existente](#apontar-o-cloudflare-tunnel-existente) para publicar o endereço inteiro, com destino `http://127.0.0.1:8081` se o conector roda no host ou `http://mesa:8080` se ele está na mesma rede Compose da mesa. O túnel usa uma conexão de saída, sem exigir IP público fixo nem redirecionamento de portas no roteador para o site.
   - Se reutilizar um túnel exclusivo da mesa, pare o conector antigo antes de ativar o novo. Não deixe dois conectores do mesmo túnel ativos apontando para cópias diferentes da mesa.
   - Se o túnel antigo também atende outros serviços, prefira criar um túnel dedicado à mesa no computador novo. Mova só a rota de `rpg.calvet.dev.br` para o túnel novo e confira se o [CNAME do subdomínio](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/dns/) aponta para ele. Deixe o conector antigo atendendo os outros serviços.

O túnel HTTP do site leva a sinalização da chamada. Áudio e vídeo usam conexões WebRTC separadas. Teste a chamada ao trocar de computador ou de rede antes de ativar um relay ou outra solução de mídia. O site não exige Cloudflare Realtime pago e o LiveKit ainda não faz parte do projeto.

## Verificações

```bash
CGO_ENABLED=0 go test -tags server ./...
CGO_ENABLED=0 go vet -tags server ./...
CGO_ENABLED=0 go build -tags server .
go test -race -tags 'server purego' ./...
npm --prefix frontend run check
npm --prefix frontend run build
```

Os testes Go cobrem acessos individuais, revogação, isolamento de estado, mídia e rolagens entre mesas e recuperação de dados após reinício. Também cobrem o registro da mesa legada sem regravar seus arquivos.

Para testar o teto do vídeo no navegador, rode `npm exec -- vite --host localhost` em `frontend/` e abra `/tests/call-media.html` no endereço indicado pelo Vite.

ponytail: um registro JSON local lido a cada requisição autenticada; a leitura cresce com o número de acessos; reavalie se começar a atrasar o polling.

ponytail: um JSON local com o histórico público por mesa; cada escrita regrava seu arquivo; reavalie se o histórico ou a frequência de gravação começar a afetar o jogo.

ponytail: trajetória animada até a face sorteada pelo servidor; não simula colisões entre dados; reavalie se colisões fizerem parte da experiência desejada.

ponytail: mídia WebRTC direta entre participantes e moderação aplicada pelo cliente autorizado; cada pessoa envia mídia para cada par; reavalie se o tamanho das chamadas começar a saturar o upload ou se for necessário cortar mídia no servidor.

As instruções para trabalhar no projeto estão em [AGENTS.md](AGENTS.md).
