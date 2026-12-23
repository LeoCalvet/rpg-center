# Instruções do projeto

Leia o [README.md](README.md) para entender o escopo da mesa e a estrutura do projeto. Responda no idioma da pessoa com quem está trabalhando.

## Princípios

- **KISS (Keep It Simple):** escolha a solução mais simples que preserve as regras da mesa e que seja fácil de ler e testar.
- **YAGNI (You Aren't Gonna Need It):** implemente somente o que a tarefa pede. Adie configurações, dependências e abstrações até existir uma necessidade concreta.
- **DRY (Don't Repeat Yourself):** procure regras e operações existentes antes de criar outras. Mantenha uma única fonte para cada regra de jogo. Semelhança entre dois trechos, por si só, não justifica uma abstração.

## Skills

- Carregue `@ponytail` antes de planejar ou alterar o código. Siga o fluxo existente, identifique as regras que já se aplicam e reaproveite os padrões do projeto. Para mudanças maiores, exponha as decisões que afetam a mesa antes de editar. Registre atalhos deliberados como `ponytail: <simplificação>; <limite>; <quando reavaliar>`.
- Carregue `@i-have-adhd` e `@humanizer` no início da sessão e use as duas juntas. Comece pela resposta ou pela próxima ação, numere passos quando houver mais de um e escreva em linguagem direta, sem fórmulas prontas.

## Estrutura técnica

- Use Go e Wails v3 em modo servidor. Mestre e jogadores acessam a aplicação pelo navegador. A máquina local roda a aplicação em Docker, e o Cloudflare Tunnel publica o endereço da mesa.
- Use Svelte com TypeScript e Vite em `frontend/src/`. O servidor Go atende a interface e as rotas da mesa, sem SvelteKit.
- Mantenha o estado e as regras da mesa em `internal/mesa/`, independentes da interface e do Wails. Coloque os testes Go ao lado do código que eles cobrem.
- A administração de códigos é local, pelo binário. Grave apenas os digests no registro de acessos e derive mesa, papel e identidade do código autenticado.

## Interface

- O tema base (modo Genérico) usa a [paleta oficial Flexoki](https://stephango.com/flexoki), nos temas claro e escuro. Módulos de sistema de RPG (como Assimilação) podem definir sua própria paleta visual nos temas claro e escuro via `data-system` em `frontend/src/style.css`, preservando contraste, legibilidade e as cores originais de imagens e modelos enviados pelo mestre.
- Centralize as variáveis semânticas de cor e superfície em `frontend/src/style.css` e reaproveite-as nos componentes e nos renderers 3D.
- A interface da mesa roda em tela única centrada na Mesa 3D, com painéis e gavetas sobrepostos para dados 3D, fichas, chamada e configurações, sem trocar de URL durante o uso.

## Regras da primeira versão

1. O mestre escolhe o fundo do tabuleiro, cria tokens circulares de personagens ou objetos com imagens de sua escolha e organiza a biblioteca em pastas. A criação de tokens não tem um limite fixo definido pelo produto.
2. Jogadores podem arrastar tokens desbloqueados quando o movimento está permitido na mesa. Só o mestre pode alterar o bloqueio individual ou geral e mover tokens independentemente do bloqueio. O bloqueio não muda a aparência do tabuleiro para os jogadores. Todos veem as posições atualizadas.
3. Rolagens públicas mostram a animação e o resultado para toda a mesa. Apenas o mestre acessa a área privada e recebe a animação e o resultado das rolagens feitas ali.
4. Mestres e jogadores autenticados acessam a chamada e seu chat na própria mesa. Só o mestre pode silenciar o microfone ou desligar a câmera de outro participante. O acesso e a moderação são validados no backend.

Valide permissões de movimento, bloqueio e acesso a rolagens no backend. Dados de rolagens privadas nunca devem ser enviados aos clientes dos jogadores.

Isole tabuleiro, biblioteca, mídia e rolagens públicas por mesa. Rolagens privadas pertencem à sessão de mestre que as fez. O nome de exibição pertence à sessão; pessoas com o mesmo nome continuam com acessos distintos.

## Verificação

Ao implementar ou alterar uma regra de jogo, cubra o comportamento com um teste focado. Para mudanças de permissões ou visibilidade, verifique o que o mestre pode fazer e o que os jogadores recebem. Ao concluir, informe quais verificações foram executadas.
