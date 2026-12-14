# Pendiente en Supabase: aviso de check-in el día de cada cliente

Desde el 2026-12-14 la app permite fijar el día de revisión de cada cliente
(Ficha del cliente › Día de revisión). Se guarda en el ajuste `checkin_freq`
como `{clientId: {day: 0-6}}` (0 = domingo … 6 = sábado), junto a la
frecuencia si la hay (`every`/`from`). Una entrada solo con `day` no cambia
la frecuencia: sigue mandando la del plan.

La app ya usa ese día en Hoy del cliente, la lista/semáforo del coach y la
última revisión. Falta la función `steps-reminder` (su código no está en
este repo), que es quien manda el aviso push de check-in:

- Al decidir a quién avisar, el día efectivo de cada cliente es
  `checkin_freq[clientId].day` si existe; si no, el día general
  `checkin_day` de Perfil (lunes por defecto).
- El aviso del día y el recordatorio de 2 días después deben contar desde
  el día de cada cliente, no desde el general.
- La frecuencia cada 2/4 semanas sigue como hasta ahora (`every`/`from`
  manuales o la regla del plan), pero la ventana empieza el día del cliente.

Sin este cambio, en la app cada cliente verá su día correcto, pero el aviso
al móvil seguirá saliendo el día general para todos.
