/** The Spanish of the panel, by its English text. See i18n.ts. */
export const ES: Readonly<Record<string, string>> = {
  // Usage
  'Same as the previous {days} days': 'Igual que los {days} días anteriores',
  '{change} vs the previous {days} days': '{change} frente a los {days} días anteriores',
  'Your balance lasts': 'Tu saldo alcanza',
  'Shown after one full day of charged requests.': 'Se muestra después de un día completo de consultas cobradas.',
  'About {perDay} requests a day over the last full day, or {per30Days} for 30 days.':
    'Unas {perDay} consultas en el último día completo, o {per30Days} en 30 días.',
  'About {perDay} requests a day over the last {days} days, or {per30Days} for 30 days.':
    'Unas {perDay} consultas por día en los últimos {days} días, o {per30Days} en 30 días.',
  'Used up': 'Agotado',
  'Until {date}': 'Hasta el {date}',
  'Over 3 years': 'Más de 3 años',
  'Past {date}': 'Más allá del {date}',
  items: 'elementos',
  Calls: 'Llamadas',
  'Requests charged': 'Consultas cobradas',
  '{n} calls were free': '{n} llamadas fueron gratis',
  Found: 'Encontrados',
  '{found} of {checked} {items} checked': '{found} de {checked} {items}',
  '{day}: {calls} calls, {charged} charged, {free} free': '{day}: {calls} llamadas, {charged} cobradas, {free} gratis',
  '{day}: {calls} calls, {charged} charged': '{day}: {calls} llamadas, {charged} cobradas',
  Charged: 'Cobradas',
  Free: 'Gratis',
  'Calls per day over the last {days} days. Busiest day: {peak}.': 'Llamadas por día en los últimos {days} días. Día con más: {peak}.',
  Today: 'Hoy',
  'Calls per day': 'Llamadas por día',
  'Show the numbers by day': 'Ver los números por día',
  'Calls and charged requests per day (UTC)': 'Llamadas y consultas cobradas por día (UTC)',
  'Day (UTC)': 'Día (UTC)',
  '{n} not found': '{n} sin resultado',
  '{n} bad requests': '{n} mal escritas',
  '{n} failed': '{n} fallidas',
  Share: 'Parte',
  'Not found': 'Sin resultado',
  'Bad request': 'Mal escritas',
  Failed: 'Fallidas',
  'Avg. time': 'Tiempo medio',
  'Calls by endpoint': 'Llamadas por tipo de consulta',
  Endpoint: 'Tipo de consulta',
  'Bad request: a malformed call, never charged. Failed: we could not answer, never charged.':
    'Mal escritas: la llamada tenía un error y no se cobra. Fallidas: no pudimos responder y no se cobra.',
  'Database answers saved you {n} requests.': 'Las respuestas de la base de datos te ahorraron {n} consultas.',
  '{n} {items} you asked the database for had no record ({share}).': '{n} {items} que pediste a la base de datos no tenían registro ({share}).',
  'Database or live': 'Base de datos o en vivo',
  'From our database': 'De nuestra base de datos',
  'Checked live': 'Consultado en vivo',
  'Results by country': 'Resultados por país',
  Country: 'País',
  '{n} more': '{n} más',
  'Average answer time': 'Tiempo medio de respuesta',
  '95% of answers within': 'El 95% responde en menos de',
  'over 30 s': 'más de 30 s',
  'Failed on our side, not charged': 'Fallas nuestras, no se cobran',
  'You disconnected before the answer': 'Te desconectaste antes de la respuesta',
  'Refused: over your rate limit': 'Rechazadas: más rápido que tu límite',
  'Refused: no balance or expired key': 'Rechazadas: sin saldo o clave vencida',
  'Speed and reliability': 'Velocidad y fiabilidad',
  'Calls by hour (UTC)': 'Llamadas por hora (UTC)',
  'Busiest at {hour}, with {share} of your calls.': 'La hora con más es {hour}, con el {share} de tus llamadas.',
  '{hour} UTC: {calls} calls': '{hour} UTC: {calls} llamadas',
  'Calls by hour of the day in UTC.': 'Llamadas por hora del día en UTC.',
  'At this pace your {n} remaining requests run out around {date}, before {end}, when your current period ends.':
    'A este ritmo, las {n} consultas que te quedan se agotan cerca del {date}, antes del {end}, cuando termina tu período.',
  'Add credits': 'Agregar consultas',
  'At this pace about {n} requests will still be unused on {date}, when your current period ends.':
    'A este ritmo, el {date}, cuando termina tu período, van a quedar unas {n} consultas sin usar.',
  'A renewal keeps them.': 'Si recargas antes, las conservas.',
  '{n} calls were refused because the key had no balance or had expired.':
    'Se rechazaron {n} llamadas porque la clave no tenía saldo o estaba vencida.',
  Renew: 'Recargar',
  '{n} calls were refused for arriving less than {seconds} s after the previous one. They were not charged. Space your calls out and none is lost.':
    'Se rechazaron {n} llamadas por llegar a menos de {seconds} s de la anterior. No se cobraron. Si las espacias, no se pierde ninguna.',
  '{country} is your weakest list: {share} {found}, against {average} across all countries.':
    '{country} es tu lista más floja: {share} {found}, contra {average} en todos los países.',
  '{n} days': '{n} días',
  Period: 'Período',
  'No calls in the last {days} days. They appear here within seconds of being made.':
    'No hay llamadas en los últimos {days} días. Aparecen aquí segundos después de hacerlas.',
  Usage: 'Uso',
  'Days are in UTC; today is still running.': 'Los días son en UTC; hoy todavía no terminó.',
  'Before {date} only charged calls were recorded.': 'Antes del {date} solo se registraban las llamadas cobradas.',
  'Download CSV': 'Descargar CSV',

  // Purchases
  'receipt for {id}': 'recibo de {id}',
  'Payments on this API key': 'Pagos de esta clave',
  Date: 'Fecha',
  Purchase: 'Compra',
  'Paid with': 'Medio de pago',
  'Amount (USD)': 'Importe (USD)',
  Receipt: 'Recibo',
  'No payments are on record for this key yet. Keys issued before purchase records were kept have no history here; support can send a receipt for those.':
    'Esta clave todavía no tiene pagos registrados.',
  Purchases: 'Compras',
  'Every payment on this key, with a PDF receipt for each. Dates are in UTC.':
    'Todos los pagos de esta clave, cada uno con su recibo en PDF. Las fechas son en UTC.',

  // A key that stopped
  'This API key was revoked': 'Esta clave fue anulada',
  'Calls with it are refused and it cannot be renewed. Contact support if you think this is a mistake.':
    'Las llamadas con ella se rechazan y no se puede recargar. Escríbenos si crees que es un error.',
  'This API key has expired': 'Esta clave venció',
  'No requests left on this key': 'A esta clave no le quedan consultas',
  'Every call is refused until it is renewed. Contact support to renew your key.':
    'Todas las llamadas se rechazan hasta que se renueve. Escríbenos para renovarla.',
  'Every call is refused until it is renewed. Renewing reactivates this same key — your integration keeps working with no code changes.':
    'Todas las llamadas se rechazan hasta que la recargues. Vuelve a funcionar esta misma clave, sin cambiar tu código.',
  'Every call is refused until you add credits. They go onto this same key — no code changes.':
    'Todas las llamadas se rechazan hasta que agregues consultas. Se suman a esta misma clave, sin cambiar tu código.',
  'Renew now': 'Recargar ahora',

  // The page
  'API docs': 'Documentación',
  'Switch between light and dark': 'Cambiar entre claro y oscuro',
  'Something wrong, or a question? Write to': '¿Algo no funciona o tienes una pregunta? Escribe a',
  'Your key': 'Tu clave',
  'That key does not exist, or it was replaced. Check that you copied all of it.':
    'Esa clave no existe o fue reemplazada. Revisa que la hayas copiado completa.',
  'Too many attempts. Wait 15 minutes and try again.': 'Demasiados intentos. Espera 15 minutos y vuelve a probar.',
  'See what it has left and what it was used for, add requests and download your receipts.':
    'Mira cuánto le queda y en qué se usó, agrega consultas y descarga tus recibos.',
  'API key': 'Clave de API',
  'Show the key': 'Mostrar la clave',
  'Keep me signed in for 30 days': 'Mantener la sesión abierta 30 días',
  'Open the panel': 'Abrir el panel',
  'It is in the mail you got when you bought it. We only store its fingerprint, so we cannot show it to you again.':
    'Está en el correo que recibiste al comprarla. Solo guardamos su huella, así que no podemos volver a mostrártela.',
  'No key yet? See the plans': '¿Todavía no tienes una? Mira los planes',
  Revoked: 'Anulada',
  Ended: 'Vencida',
  'Ends soon': 'Vence pronto',
  Working: 'Activa',
  'Requests left': 'Consultas que te quedan',
  'of {total}, {share} used': 'de {total}, {share} usado',
  'Works until': 'Funciona hasta',
  '1 day': '1 día',
  'Speed limit': 'Límite de velocidad',
  'request per second': 'consulta por segundo',
  'requests per second': 'consultas por segundo',
  'Last call': 'Última llamada',
  'None yet': 'Ninguna todavía',
  'Key issued on {date}': 'Clave emitida el {date}',
  'Pay with PayPal': 'Pagar con PayPal',
  'Pay with crypto': 'Pagar con cripto',
  '{requests} requests': '{requests} consultas',
  '{price} per 1,000 requests': '{price} cada 1,000 consultas',
  'Your key would have {requests} requests until {date}, at up to {speed} per second.':
    'Tu clave quedaría con {requests} consultas hasta el {date}, a un máximo de {speed} por segundo.',
  'There is no connection. Nothing was charged. Try again.': 'No hay conexión. No se cobró nada. Prueba de nuevo.',
  'Add requests to this key': 'Agregar consultas a esta clave',
  'One payment, nothing renews. They are added to what you have left as soon as the payment is confirmed, and your code does not change.':
    'Es un solo pago, nada se renueva. Se suman a lo que te queda apenas se confirma el pago, y tu código no cambia.',
  On: 'Activa',
  Paused: 'En pausa',
  Off: 'Cancelada',
  'PayPal charges {price} every {days} days and adds {requests} requests to this key.':
    'PayPal cobra {price} cada {days} días y suma {requests} consultas a esta clave.',
  'PayPal could not take the last payment, so it paused the subscription. You can start it again in your PayPal account.':
    'PayPal no pudo cobrar el último pago y puso la suscripción en pausa. Puedes reactivarla en tu cuenta de PayPal.',
  'The subscription was cancelled. The requests you have stay yours until the key ends.':
    'La suscripción fue cancelada. Las consultas que tienes siguen siendo tuyas hasta que venza la clave.',
  'To see it or to cancel it, ask for the link. It goes to the address that bought the key.':
    'Para verla o cancelarla, pide el enlace. Llega a la dirección que compró la clave.',
  'The mail did not leave. Try again, or write to us.': 'El correo no salió. Prueba de nuevo o escríbenos.',
  'Mail me the link': 'Enviarme el enlace',
  Subscription: 'Suscripción',
  'Next payment: {date}.': 'Próximo pago: {date}.',
  'Add requests': 'Agregar consultas',
  'Sign out': 'Salir',
  'Back to your key': 'Volver a tu clave',

  // Answers
  'That pack is not for sale any more. Reload the page.': 'Ese paquete ya no está a la venta. Recarga la página.',
  'Too many attempts. Wait an hour, or write to us.': 'Demasiados intentos. Espera una hora o escríbenos.',
  'The payment page did not open. Nothing was charged. Try again, or pay the other way.':
    'No se abrió la página de pago. No se cobró nada. Prueba de nuevo o elige el otro medio de pago.',
  'This key has no subscription.': 'Esta clave no tiene una suscripción.',
  'It was already sent. Look in the spam folder too, or write to us.': 'Ya lo enviamos. Mira también en la carpeta de spam o escríbenos.',
  'Sent. Look in the mailbox of who bought the key.': 'Enviado. Mira el correo de quien compró la clave.',
  'The file could not be made': 'No se pudo crear el archivo',
  'Try again in a minute.': 'Prueba de nuevo en un minuto.',
  'The receipt could not be made': 'No se pudo crear el recibo',
  'Try again in a minute. If it still fails, write to us with the number of the purchase.':
    'Prueba de nuevo en un minuto. Si sigue sin funcionar, escríbenos con el número de la compra.',
  'You are signed out. Reload the page and sign in again.': 'Tu sesión terminó. Recarga la página y vuelve a entrar.',
}
