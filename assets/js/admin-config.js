// Configuración pública del panel de gestión (/gestion/).
// El Client ID de Google y la URL del Worker NO son secretos; la seguridad
// real la aplica el Worker (verifica el token de Google y la lista de mails).
//
// Dejar vacío mientras se usa el modo demo local (solo en localhost).
window.DYS_ADMIN_CONFIG = {
  googleClientId: '541953160395-r4p63qmat0sku0utm2pp1ppjnohu83f5.apps.googleusercontent.com',
  workerUrl: 'https://dys-medios-gestion.dysmediagroupedition.workers.dev',
};
