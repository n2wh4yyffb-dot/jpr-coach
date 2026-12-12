# Seguridad entre clientes · revisión 2026-12-12

Revisión de solo lectura en Supabase (políticas, permisos, funciones y Storage),
sin consultar datos de clientes.

## Comprobado

- Las 19 tablas públicas tienen RLS activado.
- En general, cada cliente solo puede leer/escribir filas con su propio
  `client_id`/`user_id`/`id`; el coach (`role = 'coach'`) puede ver y gestionar
  las de todos.
- `profiles`: un cliente no puede cambiarse `role`, `status`, `notes` ni
  `email` (disparador `protect_profile_fields`).
- `billing`: desde la app no se pueden falsear estado, periodo ni ids de
  Stripe (disparador `protect_billing_fields`).
- `messages`: no se puede cambiar remitente, cliente ni fecha; el cuerpo solo
  lo edita quien lo envió (disparador `protect_message_fields`).
- `translations` no tiene políticas: solo la escribe/lee la función
  `translate` con clave de servidor.
- Storage: bucket `jpr` privado; cada cliente solo accede a su carpeta
  `<uid>/...` y solo sube/borra en `photos` y `audio`; el coach accede a todo.
- `app_settings`: el cliente activo solo lee una lista cerrada de claves
  (incluye los datos de pago por transferencia que la app le muestra);
  los ajustes por cliente se sirven con `my_settings()` filtrando por su uid.
- `health_links`: el cliente autenticado solo puede actualizar `metrics`.

## Endurecido con fase12-seguridad.sql (ejecutado 2026-12-12)

- Retirados todos los permisos de tabla a `anon`.
- Retirados `TRUNCATE`, `REFERENCES` y `TRIGGER` a `authenticated`.
- Retirada escritura de cliente en tablas de servidor (`translations`,
  `health_raw`, `health_daily`, `health_reminders`, `payments` update,
  `intake_forms` delete).
- Funciones de disparador ya no ejecutables como RPC.
- `search_path` explícito en funciones `SECURITY DEFINER`.
- Eliminada política duplicada de `health_raw`.
- Permisos por defecto de tablas futuras reducidos.

## Pendiente de decidir

- `is_active()` considera activo a todo cliente que no esté `pending`
  (incluye `paused`). Si un cliente pausado no debe poder escribir datos
  (medidas, fotos, entrenos, mensajes, salud), cambiarlo a
  `role = 'coach' or status = 'active'`.
