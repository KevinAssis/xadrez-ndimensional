# Serviços de bots

Uma vaga criada em **Adicionar bot** pertence à conta que a colocou na partida. Essa conta pode manter o serviço no navegador, no PC, no app Android ou no Termux. O servidor atribui o turno a um aparelho conectado e confere o identificador da tarefa, a vaga e o histórico antes de aceitar a jogada. Uma pessoa continua jogando manualmente por suas vagas comuns.

## Escolher quem calcula

Abra **Configurações → Interface → Serviços de bots**. A lista mostra os aparelhos conectados à sua conta, a atividade de cada um e o limite de processos. Uma aba corresponde a uma conexão. Desmarque **Jogar por esta aba** para usá-la só como painel.

- **Priorizar** direciona as próximas tarefas ao aparelho escolhido quando estiver disponível. A seleção dura até desconectar ou desabilitar aquela conexão. Os demais podem ajudar em outras partidas ou assumir se o aparelho cair.
- **Voltar à seleção automática** devolve a prioridade ao PC, seguido de Termux, app Android e navegador. Entre navegadores, uma aba visível tem preferência.
- Cada conexão pode atender um turno oficial por vez. O aparelho prioritário faz a antecipação contínua das partidas da conta se tiver esse modo ativado. Assim as outras conexões evitam duplicar previsões. Uma mudança de prioridade preserva a tarefa oficial em andamento. As memórias ficam no aparelho.

A distribuição contínua e a lista exigem a nova versão do servidor. Para testar localmente, use `npm run build` e `npm start` ou `npm run dev`.

## Pensar ao longo da partida

No navegador, habilite **Reaproveitar análises dos bots** e **Antecipar respostas dos adversários**. Em **Enquanto aguarda**, escolha **Contínua**. A opção de 1,5 s continua disponível para economia de energia. As duas opções são desligadas por padrão.

O modo contínuo mantém uma fila para as vagas dos níveis 4 e 5, exceto Pato. A fila inclui partidas com outros bots na vez. A cada atualização, compara a posição real com o caminho de cada previsão, descarta os caminhos incompatíveis e redistribui os processos. Os cálculos acontecem em rodadas de duração crescente, de 1,2 até 20 segundos cada, sem prazo global de antecipação. Uma rodada pode acabar antes pelo limite de nós da vaga. O serviço alterna entre aprofundar a resposta mais provável e explorar outras respostas de cada adversário. Guarda no máximo 32 previsões concluídas e 24 mil entradas de análise no conjunto das previsões. Uma rodada interrompida pode perder seu trabalho parcial.

O limite de processos inclui a busca oficial. O automático no navegador reserva um processador lógico quando possível e usa de 1 a 32 processos. O usuário pode escolher outro valor. O navegador e o sistema operacional ainda podem suspender uma aba, especialmente em segundo plano. O modo contínuo usa mais bateria e pode aquecer o aparelho.

Por exemplo, numa partida com quatro bots e 60 segundos por turno, com quatro processos, cada bot pode acompanhar até três minutos das outras jogadas e usar até um minuto na sua vez. Cada resposta real elimina previsões incompatíveis. Isso não garante quatro minutos de busca útil por lance. O relógio e o limite de nós podem reduzir a duração. O contador de acertos mede previsões de posição confirmadas. A decisão final recalcula lances legais e usa a memória compatível sem esperar pelos outros processos.

## PC

Use a mesma conta do jogo. Defina `XADREZ_BOT_TOKEN` ou o par `XADREZ_BOT_USER` e `XADREZ_BOT_PASSWORD` no ambiente. Prefira HTTPS fora da máquina local. Substitua a URL pela do servidor.

```sh
npm run bot:servico -- --url http://127.0.0.1:4643 --continuo --threads 4
```

Com um terminal interativo, use `estado`, `pausar`, `iniciar`, `turno`, `continuo` e `sair`. Sem `--continuo`, só há cálculo durante o turno oficial. O serviço aceita de 1 a 32 processos. Para experimentar a [rede de avaliação em 8⁴](treino-4d.md), acrescente `--modelo bots/modelos/kqk8-v1.json`. O modelo é usado na decisão oficial do nível 5 nos finais compatíveis.

O comando antigo `npm run bot -- --jogo ID --vaga 1 ...` continua separado. Ele joga por uma vaga comum específica e dispensa a distribuição de tarefas da interface.

## Termux

Gere o arquivo com `npm run bot:empacotar` no PC e copie `bots/dist/servico.mjs` para o Termux. Use Node com WebSocket e fetch globais, por exemplo Node 26. Configure as mesmas variáveis de ambiente do PC. Use a URL acessível pelo celular.

```sh
node servico.mjs --url https://seu-servidor.example --termux --continuo --threads 2
```

O arquivo inclui o motor TypeScript já compilado. O processo precisa permanecer ativo. Para usar a rede opcional, copie também seu JSON e informe o caminho com `--modelo`.

## Android

Compile com `npm run android:build`. No app **Xadrez — Bots e avisos**, configure servidor e conta. Em **Serviço de bots**, habilite **Jogar pelas vagas de bot da minha conta**. Para antecipar respostas, marque **Pensar durante os outros turnos** e selecione de um a oito processos. Salve e escolha **Iniciar sessão**. O app usa a sessão em segundo plano do monitor e pode continuar recebendo avisos de vagas manuais. Desmarque o serviço e salve para manter apenas os avisos. **Parar sessão** encerra os dois.

## Bots reserva

Escolha uma configuração no pré-jogo de uma partida avulsa ou na tela do campeonato. Ela vale para qualquer vaga que esgote o relógio. Um aparelho habilitado de quem ainda joga calcula a jogada. As conexões da conta que perdeu por tempo saem da seleção, mesmo quando ela também controla um convidado.

Um PC conectado pelo serviço de bots tem prioridade e continua responsável pela partida enquanto estiver disponível. Para oferecer um PC externo às partidas que sua conta organiza ou administra, execute o serviço com `--reservas`. Sem um aparelho elegível, o turno do reserva espera pela conexão de um. No Android, deixe os bots habilitados em **Servidor, bots e avisos**.
