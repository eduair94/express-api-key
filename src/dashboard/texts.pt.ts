/** The Portuguese (Brazil) of the panel, by its English text. See i18n.ts. */
export const PT: Readonly<Record<string, string>> = {
  // Usage
  'Same as the previous {days} days': 'Igual aos {days} dias anteriores',
  '{change} vs the previous {days} days': '{change} em relação aos {days} dias anteriores',
  'Your balance lasts': 'Seu saldo dura',
  'Shown after one full day of charged requests.': 'Aparece depois de um dia completo de consultas cobradas.',
  'About {perDay} requests a day over the last full day, or {per30Days} for 30 days.':
    'Cerca de {perDay} consultas no último dia completo, ou {per30Days} em 30 dias.',
  'About {perDay} requests a day over the last {days} days, or {per30Days} for 30 days.':
    'Cerca de {perDay} consultas por dia nos últimos {days} dias, ou {per30Days} em 30 dias.',
  'Used up': 'Esgotado',
  'Until {date}': 'Até {date}',
  'Over 3 years': 'Mais de 3 anos',
  'Past {date}': 'Além de {date}',
  items: 'itens',
  Calls: 'Chamadas',
  'Requests charged': 'Consultas cobradas',
  '{n} calls were free': '{n} chamadas foram grátis',
  Found: 'Encontrados',
  '{found} of {checked} {items} checked': '{found} de {checked} {items}',
  '{day}: {calls} calls, {charged} charged, {free} free': '{day}: {calls} chamadas, {charged} cobradas, {free} grátis',
  '{day}: {calls} calls, {charged} charged': '{day}: {calls} chamadas, {charged} cobradas',
  Charged: 'Cobradas',
  Free: 'Grátis',
  'Calls per day over the last {days} days. Busiest day: {peak}.': 'Chamadas por dia nos últimos {days} dias. Dia com mais: {peak}.',
  Today: 'Hoje',
  'Calls per day': 'Chamadas por dia',
  'Show the numbers by day': 'Ver os números por dia',
  'Calls and charged requests per day (UTC)': 'Chamadas e consultas cobradas por dia (UTC)',
  'Day (UTC)': 'Dia (UTC)',
  '{n} not found': '{n} sem resultado',
  '{n} bad requests': '{n} com erro na chamada',
  '{n} failed': '{n} com falha',
  Share: 'Parte',
  'Not found': 'Sem resultado',
  'Bad request': 'Erro na chamada',
  Failed: 'Falhas',
  'Avg. time': 'Tempo médio',
  'Calls by endpoint': 'Chamadas por tipo de consulta',
  Endpoint: 'Tipo de consulta',
  'Bad request: a malformed call, never charged. Failed: we could not answer, never charged.':
    'Erro na chamada: ela estava mal escrita e não é cobrada. Falhas: não conseguimos responder e não é cobrado.',
  'Database answers saved you {n} requests.': 'As respostas do banco de dados economizaram {n} consultas.',
  '{n} {items} you asked the database for had no record ({share}).': '{n} {items} que você pediu ao banco de dados não tinham registro ({share}).',
  'Database or live': 'Banco de dados ou ao vivo',
  'From our database': 'Do nosso banco de dados',
  'Checked live': 'Consultado ao vivo',
  'Results by country': 'Resultados por país',
  Country: 'País',
  '{n} more': 'mais {n}',
  'Average answer time': 'Tempo médio de resposta',
  '95% of answers within': '95% das respostas em até',
  'over 30 s': 'mais de 30 s',
  'Failed on our side, not charged': 'Falhas nossas, não cobradas',
  'You disconnected before the answer': 'Você desconectou antes da resposta',
  'Refused: over your rate limit': 'Recusadas: acima do seu limite de velocidade',
  'Refused: no balance or expired key': 'Recusadas: sem saldo ou chave vencida',
  'Speed and reliability': 'Velocidade e confiabilidade',
  'Calls by hour (UTC)': 'Chamadas por hora (UTC)',
  'Busiest at {hour}, with {share} of your calls.': 'O horário com mais é {hour}, com {share} das suas chamadas.',
  '{hour} UTC: {calls} calls': '{hour} UTC: {calls} chamadas',
  'Calls by hour of the day in UTC.': 'Chamadas por hora do dia em UTC.',
  'At this pace your {n} remaining requests run out around {date}, before {end}, when your current period ends.':
    'Nesse ritmo, as {n} consultas que restam acabam perto de {date}, antes de {end}, quando termina o seu período.',
  'Add credits': 'Adicionar consultas',
  'At this pace about {n} requests will still be unused on {date}, when your current period ends.':
    'Nesse ritmo, em {date}, quando termina o seu período, ainda vão sobrar cerca de {n} consultas.',
  'A renewal keeps them.': 'Se você recarregar antes, não as perde.',
  '{n} calls were refused because the key had no balance or had expired.':
    '{n} chamadas foram recusadas porque a chave estava sem saldo ou vencida.',
  Renew: 'Recarregar',
  '{n} calls were refused for arriving less than {seconds} s after the previous one. They were not charged. Space your calls out and none is lost.':
    '{n} chamadas foram recusadas por chegar menos de {seconds} s depois da anterior. Elas não foram cobradas. Com um intervalo entre elas, nenhuma se perde.',
  '{country} is your weakest list: {share} {found}, against {average} across all countries.':
    '{country} é a sua lista mais fraca: {share} {found}, contra {average} em todos os países.',
  '{n} days': '{n} dias',
  Period: 'Período',
  'No calls in the last {days} days. They appear here within seconds of being made.':
    'Nenhuma chamada nos últimos {days} dias. Elas aparecem aqui segundos depois de feitas.',
  Usage: 'Uso',
  'Days are in UTC; today is still running.': 'Os dias são em UTC; hoje ainda não terminou.',
  'Before {date} only charged calls were recorded.': 'Antes de {date} só as chamadas cobradas eram registradas.',
  'Download CSV': 'Baixar CSV',

  // Purchases
  'receipt for {id}': 'recibo de {id}',
  'Payments on this API key': 'Pagamentos desta chave',
  Date: 'Data',
  Purchase: 'Compra',
  'Paid with': 'Forma de pagamento',
  'Amount (USD)': 'Valor (USD)',
  Receipt: 'Recibo',
  'No payments are on record for this key yet. Keys issued before purchase records were kept have no history here; support can send a receipt for those.':
    'Esta chave ainda não tem pagamentos registrados.',
  Purchases: 'Compras',
  'Every payment on this key, with a PDF receipt for each. Dates are in UTC.':
    'Todos os pagamentos desta chave, cada um com o seu recibo em PDF. As datas são em UTC.',

  // A key that stopped
  'This API key was revoked': 'Esta chave foi anulada',
  'Calls with it are refused and it cannot be renewed. Contact support if you think this is a mistake.':
    'As chamadas com ela são recusadas e não é possível recarregá-la. Escreva para nós se achar que é um erro.',
  'This API key has expired': 'Esta chave venceu',
  'No requests left on this key': 'Esta chave está sem consultas',
  'Every call is refused until it is renewed. Contact support to renew your key.':
    'Todas as chamadas são recusadas até ela ser renovada. Escreva para nós para renová-la.',
  'Every call is refused until it is renewed. Renewing reactivates this same key — your integration keeps working with no code changes.':
    'Todas as chamadas são recusadas até você recarregar. Esta mesma chave volta a funcionar, sem mudar o seu código.',
  'Every call is refused until you add credits. They go onto this same key — no code changes.':
    'Todas as chamadas são recusadas até você adicionar consultas. Elas entram nesta mesma chave, sem mudar o seu código.',
  'Renew now': 'Recarregar agora',

  // The page
  'API docs': 'Documentação',
  'Switch between light and dark': 'Alternar entre claro e escuro',
  'Something wrong, or a question? Write to': 'Algo não funciona ou ficou com dúvida? Escreva para',
  'Your key': 'Sua chave',
  'That key does not exist, or it was replaced. Check that you copied all of it.':
    'Essa chave não existe ou foi substituída. Confira se você a copiou inteira.',
  'Too many attempts. Wait 15 minutes and try again.': 'Tentativas demais. Espere 15 minutos e tente de novo.',
  'See what it has left and what it was used for, add requests and download your receipts.':
    'Veja quanto resta e no que foi usada, adicione consultas e baixe seus recibos.',
  'API key': 'Chave de API',
  'Show the key': 'Mostrar a chave',
  'Keep me signed in for 30 days': 'Manter a sessão aberta por 30 dias',
  'Open the panel': 'Abrir o painel',
  'It is in the mail you got when you bought it. We only store its fingerprint, so we cannot show it to you again.':
    'Ela está no e-mail que você recebeu na compra. Só guardamos a impressão digital dela, então não podemos mostrá-la de novo.',
  'No key yet? See the plans': 'Ainda não tem uma? Veja os planos',
  Revoked: 'Anulada',
  Ended: 'Vencida',
  'Ends soon': 'Vence em breve',
  Working: 'Ativa',
  'Requests left': 'Consultas restantes',
  'of {total}, {share} used': 'de {total}, {share} usado',
  'Works until': 'Funciona até',
  '1 day': '1 dia',
  'Speed limit': 'Limite de velocidade',
  'request per second': 'consulta por segundo',
  'requests per second': 'consultas por segundo',
  'Last call': 'Última chamada',
  'None yet': 'Nenhuma ainda',
  'Key issued on {date}': 'Chave emitida em {date}',
  'Pay with PayPal': 'Pagar com PayPal',
  'Pay with crypto': 'Pagar com cripto',
  '{requests} requests': '{requests} consultas',
  '{price} per 1,000 requests': '{price} por 1.000 consultas',
  'Your key would have {requests} requests until {date}, at up to {speed} per second.':
    'Sua chave ficaria com {requests} consultas até {date}, com no máximo {speed} por segundo.',
  'There is no connection. Nothing was charged. Try again.': 'Sem conexão. Nada foi cobrado. Tente de novo.',
  'Add requests to this key': 'Adicionar consultas a esta chave',
  'One payment, nothing renews. They are added to what you have left as soon as the payment is confirmed, and your code does not change.':
    'É um pagamento só, nada se renova. Elas são somadas ao que resta assim que o pagamento é confirmado, e o seu código não muda.',
  On: 'Ativa',
  Paused: 'Em pausa',
  Off: 'Cancelada',
  'PayPal charges {price} every {days} days and adds {requests} requests to this key.':
    'O PayPal cobra {price} a cada {days} dias e soma {requests} consultas a esta chave.',
  'PayPal could not take the last payment, so it paused the subscription. You can start it again in your PayPal account.':
    'O PayPal não conseguiu cobrar o último pagamento e pausou a assinatura. Você pode reativá-la na sua conta do PayPal.',
  'The subscription was cancelled. The requests you have stay yours until the key ends.':
    'A assinatura foi cancelada. As consultas que você tem continuam suas até a chave vencer.',
  'To see it or to cancel it, ask for the link. It goes to the address that bought the key.':
    'Para vê-la ou cancelá-la, peça o link. Ele vai para o endereço que comprou a chave.',
  'The mail did not leave. Try again, or write to us.': 'O e-mail não saiu. Tente de novo ou escreva para nós.',
  'Mail me the link': 'Enviar o link para mim',
  Subscription: 'Assinatura',
  'Next payment: {date}.': 'Próximo pagamento: {date}.',
  'Add requests': 'Adicionar consultas',
  'Sign out': 'Sair',
  'Back to your key': 'Voltar para a sua chave',

  // Answers
  'That pack is not for sale any more. Reload the page.': 'Esse pacote não está mais à venda. Recarregue a página.',
  'Too many attempts. Wait an hour, or write to us.': 'Tentativas demais. Espere uma hora ou escreva para nós.',
  'The payment page did not open. Nothing was charged. Try again, or pay the other way.':
    'A página de pagamento não abriu. Nada foi cobrado. Tente de novo ou escolha a outra forma de pagamento.',
  'This key has no subscription.': 'Esta chave não tem assinatura.',
  'It was already sent. Look in the spam folder too, or write to us.': 'Já enviamos. Olhe também na pasta de spam ou escreva para nós.',
  'Sent. Look in the mailbox of who bought the key.': 'Enviado. Olhe o e-mail de quem comprou a chave.',
  'The file could not be made': 'Não foi possível criar o arquivo',
  'Try again in a minute.': 'Tente de novo em um minuto.',
  'The receipt could not be made': 'Não foi possível criar o recibo',
  'Try again in a minute. If it still fails, write to us with the number of the purchase.':
    'Tente de novo em um minuto. Se continuar, escreva para nós com o número da compra.',
  'You are signed out. Reload the page and sign in again.': 'Sua sessão terminou. Recarregue a página e entre de novo.',
}
