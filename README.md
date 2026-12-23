# Mesa virtual de RPG

Uma plataforma para jogar RPG de mesa com amigos, hospedada no meu laptop ou no meu PC (Ryzen 7600 e Radeon 7600). A mesma instância pode hospedar várias mesas, cada uma com seu tabuleiro, sua biblioteca e suas rolagens.

## Mesa 3D em tela única

Toda a interface da mesa roda em uma única tela centrada na **Mesa 3D**, sem troca de URL ao abrir dados, fichas, chamada ou configurações.

- Para o mestre, o cenário 3D ocupa a janela inteira com salvamento automático por mesa e visual limpo inspirado em *Cube World* (cubos sólidos com cores vivas e Ambient Occlusion por vértice). As alterações aparecem ao recarregar a página ou reiniciar o servidor.
- Controles estilo Minecraft Criativo (sem nenhuma tecla com `Ctrl` na movimentação): clique no cenário para travar o mouse na mira central e girar a visão livremente (`Esc` solta o mouse para usar o menu do topo). Use `WASD` (ou setas) para andar, toque `W` duas vezes para correr, `Espaço` para subir e `Shift` para descer.
- Edição direta com grade inteira `1×1×1` e orientação automática: clique esquerdo coloca 1 bloco ou peça, clique direito (ou `Delete`) quebra 1 bloco, e clique do meio (scroll) copia o bloco e a cor mirados para o espaço ativo. Escadas, lajes, paredes e modelos viram automaticamente para o lado do olhar; mirar na metade superior de uma face ou embaixo de um teto coloca escada de ponta cabeça ou laje no topo. Para ajustes manuais criativos em todos os eixos: `R` gira +90° na horizontal (`Y`), `T` tomba lateralmente em +90° (`Z`, transformando uma escada em quina vertical em L vista de cima), `Q` inclina frontalmente em +90° (`X`, útil para janelas no bloco vazado) e `0` volta ao modo automático.
- Barra rápida (`1` a `9` ou roda do mouse) na base da tela e **Inventário** (`E`) no padrão do Minecraft 1.19.3: abas por categoria (`Todos`, `Formas`, `Construção`, `Natureza`, `Criaturas`, `Mobília`, `Plantas`, pastas de campanha em `mapas/<campanha>/modelos/` e `Mapa JSON`), barra de pesquisa global, botões `+ Categoria` e `+ Importar modelo` (com escala `X×Y×Z` editável) e grade com **todos os blocos, formas e modelos 3D rodando ao vivo em 3D** (a hitbox e a colisão acompanham o tamanho `W×H×D` de cada modelo). Um clique equipa direto na hotbar; duplo clique equipa e volta à mesa. A aba **Mapa JSON** (`PUT /api/mesa-3d`, até 100.000 blocos) é exclusiva para gerar, importar ou exportar mapas inteiros usando qualquer `modelId` do inventário.
- Geração de modelos 3D sob demanda com qualquer IA (OpenAI, OpenRouter, DeepSeek, Kimi ou modelos locais no Ollama/LM Studio) via `scripts/modelo-ia.mjs` (`gerar`, `compilar`, `assistir` e `catalogo --prompt`, veja [MODELOS_IA.md](MODELOS_IA.md)). O catálogo `./modelos-ia/CATALOGO.json` permite que outra IA monte cenários inteiros reaproveitando os modelos já salvos (exemplo pronto em `exemplos/encontro-cervo-fazenda.json`).
- **Seleção de área** (`B`): marque dois cantos no cenário para preencher, levantar paredes, pintar cor ou apagar até 4.096 blocos de uma vez (com ajuste de altura `-Y`/`+Y` e um único `Ctrl+Z`/`Ctrl+Y` para desfazer ou refazer toda a área). O cubo da origem `(0, 0, 0)` permanece fixo.
- **Três modos de uso na mesma tela**: **Criação** (mestre constrói o cenário estilo Minecraft), **Mestre** (sessão ativa com câmera livre, **Entidades 3D** clicáveis com PV, ficha vinculada, visibilidade oculta/visível, trava individual/geral e promoção de qualquer modelo do cenário a Entidade com 1 clique) e **Jogador** (vê o cenário 3D ao vivo, inspeciona entidades visíveis e move seu próprio boneco clicando no destino com prévia e distância em blocos).
- **Mochila / Itens & Pistas** e **Fichas** disponíveis para jogadores tanto no sistema genérico/agnóstico quanto em Assimilação RPG: o mestre pode enviar itens ou pistas/mapas (com imagem) diretamente para um jogador específico ou para toda a mesa, salvando na mochila e exibindo na tela na hora.

## Entrar e navegar

- Entre com o código privado daquela mesa. Quem joga também informa o nome de exibição. Dois jogadores podem usar o mesmo nome: cada um entra com seu próprio código. No menu do topo, use **Alterar nome** para mudar o nome na sessão e nas próximas rolagens. As anteriores conservam o nome original.
- Há uma mesa ativa por perfil de navegador. Para trocar, use **Sair** e entre com o código da outra mesa. Perfis ou navegadores distintos podem entrar em mesas diferentes ao mesmo tempo.
- A barra superior flutuante abre **Dados**, **Ficha**, **Chamada** e **Configurações** (mestre) como sobreposições ou gavetas sem desmontar a Mesa 3D nem trocar a URL. O botão **Som / Mudo** silencia ou ativa os efeitos sonoros sintetizados via Web Audio.
- A interface usa um visual de estúdio 3D em grafite (tema escuro) e claro limpo (tema claro), com cor de destaque configurável pela mesa, mantendo as cores originais dos modelos 3D e texturas.

## Dados

- Clique em **Dados** na barra superior para abrir a bandeja 3D sobre a mesa. Se outra pessoa rolar enquanto o painel estiver fechado, um cartão 3D ao vivo aparece no canto com a animação e o resultado.
- Clique nos símbolos de d4, d6, d8, d10, d12, d20 ou d100 para adicionar até 20 dados à rolagem. Para remover um dado, clique em **−** ou no próprio dado flutuante.
- Clique em **Rolar** para lançar os dados na bandeja 3D com som sintetizado via Web Audio. Os dados permanecem visíveis na bandeja após a parada, com botão **Rever** e **Histórico**. Sem WebGL ou com movimento reduzido, o resultado continua legível em texto.
- O mestre alterna entre **Públicos** e **Privados** dentro do mesmo painel de **Dados**. O histórico privado pertence à sessão que fez as rolagens, expira com o fim da sessão ou reinício do servidor e não é gravado no disco.
- Com **Assimilação** ativo, o modo **Assimilação** rola d6 (argila), d10 (osso) e d12 (musgo) com símbolos de Joaninha (Sucesso), Cervo (Adaptação) e Coruja (Pressão). Depois que os dados param na bandeja, quem rolou pode clicar diretamente nos dados 3D (ou nos botões abaixo) para levitar e manter os dados escolhidos e ajustar os símbolos manualmente.

## Sistema de RPG e fichas

- Em **Configurações → Sistema de RPG**, o mestre escolhe o sistema ativo da mesa: **Assimilação** (padrão) ou **Genérico**. Voltar para um sistema recupera suas fichas. Os dados numéricos ficam disponíveis nos dois modos.
- Cada sistema tem uma cor de destaque Flexoki salva na mesa. O azul é o padrão. Claro e escuro continuam sendo preferências individuais. Em Assimilação, o mestre também pode definir o equilíbrio inicial do Cabo de Guerra e as permissões de equipamentos extras.
- Com **Assimilação** ativo, cada jogador cria sua ficha pelo link **Ficha**, com o mesmo código individual da mesa. É possível salvar rascunhos e retomar a criação. Com a ficha concluída, **Preparar teste** abre Dados com uma sugestão editável. Registre manualmente as mutações iniciais e combine os Propósitos Coletivos com o grupo.
- O mestre tem uma biblioteca em **Ficha**. Pode criar personagens, abrir fichas dos jogadores, organizar cartões em pastas e incluir um retrato opcional. A biblioteca de fichas tem pastas próprias, separadas das pastas de tokens.
- No modo **Genérico**, **Ficha** é exclusiva do mestre. Os módulos podem ser reorganizados, recolhidos, ampliados ou estreitados, com campos de texto e categorias.

## Chamada

- Mestres e jogadores podem entrar na chamada da própria mesa e usar seu chat. Abra **Chamada** na barra superior e clique em **Entrar na chamada**. Microfone e câmera começam desligados. Na grade, o contorno destaca quem está falando; os cartões indicam o estado de cada dispositivo.
- A qualidade preferida da câmera é 1280 × 720 pixels (720p) a 30 quadros por segundo. Quando o navegador aceita o ajuste, o teto de vídeo é de 2,5 Mbit/s por conexão com outro participante. A qualidade real pode baixar conforme a câmera ou a rede. A banda total varia com o número de participantes, o áudio e o overhead dos protocolos.
- O mestre pode silenciar o microfone ou desligar a câmera de outro participante. A pessoa continua ouvindo e pode religar os próprios dispositivos a qualquer momento.
- O chat só envia mensagens a quem está na chamada daquela mesa naquele momento. Ele não é gravado nem recuperado ao sair e entrar novamente.
- Ao voltar para **Mesa** na mesma aba, a chamada continua ativa e os vídeos aparecem no painel direito. Clique no seu próprio cartão para ligar ou silenciar o microfone. A chamada também permanece ativa em **Dados**. Use **Chamada** na barra superior para voltar à grade, aos controles de câmera e ao chat. Recarregar ou fechar a aba encerra a conexão.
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

Para instalar uma cópia independente em outro computador, instale o Git e o Docker com suporte a contêineres Linux e Compose 2.30 ou posterior.

1. Clone o repositório e entre na pasta:

   ```bash
   git clone https://github.com/LeoCalvet/rpg-center.git
   cd rpg-center
   ```

2. Crie o volume local e inicie o servidor:

   ```bash
   docker volume create mesa-rpg-dados
   docker compose up -d --build
   ```

3. Confira se o servidor está respondendo e [crie uma mesa e seus códigos de acesso](#administrar-mesas-e-códigos). Abra [http://localhost:8081](http://localhost:8081) no computador que roda o Docker.

   ```bash
   curl -f http://127.0.0.1:8081/health
   ```

Para acesso pelo navegador de outros aparelhos, [publique a aplicação com o Cloudflare Tunnel](#apontar-o-cloudflare-tunnel-existente). Se as duas instalações forem ficar online, use um subdomínio diferente para a nova.

Use `docker compose up -d --build` também para aplicar atualizações e `docker compose logs mesa` para ver erros de inicialização. Se `mesa-rpg-dados` já existe nesse computador, o Compose usa o mesmo volume. Mantenha parado qualquer contêiner manual que use esse volume. Se o volume tem uma mesa da versão anterior, faça o [backup](#persistência-e-backup) antes de atualizar e siga [Registrar a mesa legada](#registrar-a-mesa-legada).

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

### Desenvolver com atualizações ao salvar

Com o volume `mesa-rpg-dados` criado, rode uma vez ao começar a trabalhar:

```bash
docker compose -f compose.yaml -f compose.dev.yaml up --build --watch
```

- O `--build` inicial inclui alterações feitas com o Watch desligado. Depois disso, basta salvar os arquivos com o comando rodando.
- Abra [http://localhost:5173](http://localhost:5173) para desenvolver. O Vite atualiza a interface ao salvar e encaminha a API e os WebSockets ao Go. Editar Svelte, TypeScript ou CSS não reinicia o servidor nem encerra o login.
- [http://localhost:8081](http://localhost:8081) mostra o frontend compilado na última construção da imagem. As duas portas usam o mesmo backend e os mesmos dados.
- Ao salvar código Go, `go.mod`, `go.sum` ou arquivos do build Docker, o Compose recompila a imagem e reinicia o Go automaticamente. Esse reinício encerra as sessões; as mesas, os modelos e os códigos continuam no volume.

Use uma versão do Docker Compose com suporte a `develop.watch.include` e à ação `restart`. Se mudar um dos arquivos `compose*.yaml`, encerre e execute o comando novamente. O `docker compose up -d --build` da instalação publicada continua usando só o `compose.yaml`.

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

Após a primeira edição da Mesa 3D, o cenário fica em `mesa-3d.json`, no mesmo diretório que `mesa.json`. A biblioteca 3D usa `biblioteca-3d.json` e guarda os uploads em `modelos-3d/`. Esses arquivos fazem parte do backup do volume.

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

Para medir a Mesa 3D, abra `/tests/board3d-benchmark.html` pelo mesmo Vite. O teste usa 64, 4.096 e 16.384 cubos para medir a mira, e 400 escadas para medir chamadas de desenho e 20 ciclos de entrada e saída. Também verifica se a cena volta a desenhar depois de uma perda simulada de contexto WebGL. Compare mediana, p95 e chamadas de desenho com o mesmo navegador, GPU, resolução e escala de tela; o teste não impõe tempos de corte que dependem da máquina.

Para medir fluidez na máquina em que ocorre o travamento, grave em [Performance no DevTools](https://developer.chrome.com/docs/devtools/performance) enquanto voa e alterna entre Mesa e Mesa 3D, com os mesmos modelos. Compare os quadros perdidos e as tarefas longas na faixa **Main**. Se o problema aparecer depois de várias idas e voltas, compare também os gráficos de memória e veja se eles voltam ao patamar inicial. O benchmark sintético não substitui essa captura no navegador e GPU que exibem o problema.

ponytail: um registro JSON local lido a cada requisição autenticada; a leitura cresce com o número de acessos; reavalie se começar a atrasar o polling.

ponytail: o Watch reaproveita o build Docker da mesa quando o Go muda; isso reinicia o processo e invalida os logins; reavalie se recompilar ou entrar novamente começar a atrapalhar o desenvolvimento do backend.

ponytail: um JSON local com o histórico público por mesa; cada escrita regrava seu arquivo; reavalie se o histórico ou a frequência de gravação começar a afetar o jogo.

ponytail: um cenário 3D por mesa em JSON, regravado e devolvido inteiro por edição; o custo cresce com a quantidade de cubos; reavalie ao medir cenários grandes ou adicionar múltiplos cenários.

ponytail: formas prontas compartilham chamadas de desenho, e GLBs repetidos compartilham geometria e materiais com um objeto por peça; modelos importados muito repetidos ainda aumentam as chamadas; reavalie quando um perfil com GLBs mostrar esse custo.

ponytail: a Mesa 3D desenha sob demanda, com orçamento de aproximadamente 2 milhões de pixels por quadro e sem antisserrilhamento da GPU; telas densas podem perder nitidez; reavalie com medições no hardware que usa a mesa.

ponytail: trajetória animada até a face sorteada pelo servidor; não simula colisões entre dados; reavalie se colisões fizerem parte da experiência desejada.

ponytail: mídia WebRTC direta entre participantes e moderação aplicada pelo cliente autorizado; cada pessoa envia mídia para cada par; reavalie se o tamanho das chamadas começar a saturar o upload ou se for necessário cortar mídia no servidor.

ponytail: laser com os 96 pontos mais recentes por traço e oito cores Flexoki; traços longos perdem o início e as cores se repetem em mesas maiores; reavalie se esses limites dificultarem apontar e identificar participantes.

As instruções para trabalhar no projeto estão em [AGENTS.md](AGENTS.md).
