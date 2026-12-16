// -----------------------------------------------------------------------------
// Texts the integration sends to Gladys outside the widget (src/widgets.js):
// connection status, the "Search" report and the errors a user sees. Four
// languages, the four of the Gladys interface; German says "du", Spanish
// "usted". test/i18n.test.js checks every table.
// -----------------------------------------------------------------------------

/**
 * An error Gladys shows in red, in every language: the handlers throw it for
 * every failure, and only return real successes (shown in green).
 */
export class ActionFailure extends Error {
  constructor(text) {
    super(text.en);
    this.message = text;
  }
}

export const INIT_FAILED = {
  en: 'Initialization failed, check the integration logs.',
  fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
  de: 'Initialisierung fehlgeschlagen, sieh dir die Protokolle der Integration an.',
  es: 'La inicialización ha fallado, consulte los registros de la integración.',
};

// Shown by Gladys under the integration name when it is not connected.
export const CONNECTION_TEXT = {
  noHost: {
    en: 'Enter the IP address of each Kumo adapter in the configuration.',
    fr: "Saisissez l'adresse IP de chaque adaptateur Kumo dans la configuration.",
    de: 'Gib in der Konfiguration die IP-Adresse jedes Kumo-Adapters ein.',
    es: 'Introduzca la dirección IP de cada adaptador Kumo en la configuración.',
  },
  noKey: {
    en: 'No unit answers with a valid key: enter your Kumo account or the keys of the units.',
    fr: 'Aucune unité ne répond avec une clé valide : saisissez votre compte Kumo ou les clés des unités.',
    de: 'Keine Einheit antwortet mit einem gültigen Schlüssel: Gib dein Kumo-Konto oder die Schlüssel der Einheiten ein.',
    es: 'Ninguna unidad responde con una clave válida: introduzca su cuenta Kumo o las claves de las unidades.',
  },
  noAnswer: {
    en: 'No Mitsubishi indoor unit answers.',
    fr: 'Aucune unité intérieure Mitsubishi ne répond.',
    de: 'Keine Mitsubishi-Inneneinheit antwortet.',
    es: 'Ninguna unidad interior Mitsubishi responde.',
  },
};

// Errors of a command, shown by Gladys (scene, widget, device box).
export const ERROR_TEXT = {
  unreachable: {
    en: 'The indoor unit does not answer. Check that it is powered and on the Wi-Fi.',
    fr: "L'unité intérieure ne répond pas. Vérifiez qu'elle est alimentée et connectée au Wi-Fi.",
    de: 'Die Inneneinheit antwortet nicht. Prüfe, ob sie Strom hat und im WLAN ist.',
    es: 'La unidad interior no responde. Compruebe que está alimentada y conectada al wifi.',
  },
  auth: {
    en: 'The Kumo adapter refuses the key: run a search to fetch the keys again.',
    fr: "L'adaptateur Kumo refuse la clé : lancez une recherche pour récupérer de nouveau les clés.",
    de: 'Der Kumo-Adapter lehnt den Schlüssel ab: Starte eine Suche, um die Schlüssel neu abzurufen.',
    es: 'El adaptador Kumo rechaza la clave: inicie una búsqueda para obtener de nuevo las claves.',
  },
  busy: {
    en: 'The Kumo adapter is out of memory. Try again; if it persists, power-cycle the indoor unit.',
    fr: "L'adaptateur Kumo manque de mémoire. Réessayez ; si cela persiste, coupez puis rétablissez le courant de l'unité.",
    de: 'Der Kumo-Adapter hat keinen Speicher mehr. Versuch es erneut; falls es bleibt, trenne die Inneneinheit kurz vom Strom.',
    es: 'El adaptador Kumo se ha quedado sin memoria. Inténtelo de nuevo; si persiste, desconecte y vuelva a conectar la unidad.',
  },
  unknown: {
    en: 'This indoor unit is not known yet: run a search in the integration.',
    fr: "Cette unité intérieure est inconnue : lancez une recherche dans l'intégration.",
    de: 'Diese Inneneinheit ist noch unbekannt: Starte eine Suche in der Integration.',
    es: 'Esta unidad interior aún no es conocida: inicie una búsqueda en la integración.',
  },
  mode: {
    en: 'This indoor unit does not offer this mode.',
    fr: 'Cette unité intérieure ne propose pas ce mode.',
    de: 'Diese Inneneinheit bietet diesen Modus nicht an.',
    es: 'Esta unidad interior no ofrece este modo.',
  },
  value: {
    en: 'Value refused by this indoor unit.',
    fr: 'Valeur refusée par cette unité intérieure.',
    de: 'Wert von dieser Inneneinheit abgelehnt.',
    es: 'Valor rechazado por esta unidad interior.',
  },
  refused: {
    en: 'The indoor unit refused the command.',
    fr: "L'unité intérieure a refusé la commande.",
    de: 'Die Inneneinheit hat den Befehl abgelehnt.',
    es: 'La unidad interior ha rechazado la orden.',
  },
  readOnly: {
    en: 'This feature cannot be controlled.',
    fr: 'Cette fonctionnalité ne se pilote pas.',
    de: 'Diese Funktion lässt sich nicht steuern.',
    es: 'Esta función no se puede controlar.',
  },
  noDevice: {
    en: 'No Mitsubishi indoor unit in Gladys yet: add them from the Discovery tab.',
    fr: "Aucune unité intérieure Mitsubishi dans Gladys : ajoutez-les depuis l'onglet Découverte.",
    de: 'Noch keine Mitsubishi-Inneneinheit in Gladys: Füge sie im Tab „Entdecken“ hinzu.',
    es: 'Aún no hay ninguna unidad interior Mitsubishi en Gladys: añádalas desde la pestaña Descubrimiento.',
  },
};

/** The multi-language text of an error key (ERROR_TEXT), `value` when unknown. */
export const errorText = (key) => ERROR_TEXT[key] ?? ERROR_TEXT.value;

/** After a partial "turn all off": the units that may still run. */
export const stillOnText = (names) => ({
  en: `Not turned off: ${names}.`,
  fr: `Non éteintes : ${names}.`,
  de: `Nicht ausgeschaltet: ${names}.`,
  es: `No apagadas: ${names}.`,
});

const MAX_LISTED = 8;

// The pieces of the "Search" report, one table per language.
export const SEARCH_TEXT = {
  en: {
    noHost: 'No adapter address: enter the IP address of each Kumo adapter in the configuration.',
    count: (total, reachable) => `${total} indoor unit(s), ${reachable} answering:`,
    unreachable: 'not answering',
    noAnswer: (list) => `No answer from ${list}.`,
    noKey: (list) => `No valid key for ${list}.`,
    cloud: (units, keys) => `Kumo cloud: ${units} unit(s), keys of ${keys} retrieved.`,
    cloudLogin: 'Kumo cloud: the account is refused, check the email and password.',
    cloudFailed: 'Kumo cloud: the keys could not be retrieved (service unreachable or changed).',
    ignored: (list) => `Ignored addresses: ${list}.`,
    ignoredKeys: (count) => `${count} key entry(ies) ignored: expected IP,password,crypto serial.`,
  },
  fr: {
    noHost:
      "Aucune adresse d'adaptateur : saisissez l'adresse IP de chaque adaptateur Kumo dans la configuration.",
    count: (total, reachable) => `${total} unité(s) intérieure(s), ${reachable} répondent :`,
    unreachable: 'ne répond pas',
    noAnswer: (list) => `Pas de réponse de ${list}.`,
    noKey: (list) => `Aucune clé valide pour ${list}.`,
    cloud: (units, keys) => `Cloud Kumo : ${units} unité(s), clés de ${keys} récupérées.`,
    cloudLogin: "Cloud Kumo : le compte est refusé, vérifiez l'e-mail et le mot de passe.",
    cloudFailed: 'Cloud Kumo : impossible de récupérer les clés (service injoignable ou modifié).',
    ignored: (list) => `Adresses ignorées : ${list}.`,
    ignoredKeys: (count) =>
      `${count} clé(s) ignorée(s) : format attendu IP,mot de passe,numéro crypto.`,
  },
  de: {
    noHost:
      'Keine Adapteradresse: Gib in der Konfiguration die IP-Adresse jedes Kumo-Adapters ein.',
    count: (total, reachable) => `${total} Inneneinheit(en), davon ${reachable} erreichbar:`,
    unreachable: 'antwortet nicht',
    noAnswer: (list) => `Keine Antwort von ${list}.`,
    noKey: (list) => `Kein gültiger Schlüssel für ${list}.`,
    cloud: (units, keys) => `Kumo-Cloud: ${units} Einheit(en), Schlüssel von ${keys} abgerufen.`,
    cloudLogin: 'Kumo-Cloud: Das Konto wird abgelehnt, prüfe E-Mail und Passwort.',
    cloudFailed:
      'Kumo-Cloud: Die Schlüssel konnten nicht abgerufen werden (Dienst nicht erreichbar oder geändert).',
    ignored: (list) => `Ignorierte Adressen: ${list}.`,
    ignoredKeys: (count) =>
      `${count} Schlüsseleintrag/-einträge ignoriert: erwartet IP,Passwort,Crypto-Seriennummer.`,
  },
  es: {
    noHost:
      'Ninguna dirección de adaptador: introduzca la dirección IP de cada adaptador Kumo en la configuración.',
    count: (total, reachable) => `${total} unidad(es) interior(es), ${reachable} responden:`,
    unreachable: 'no responde',
    noAnswer: (list) => `Sin respuesta de ${list}.`,
    noKey: (list) => `Ninguna clave válida para ${list}.`,
    cloud: (units, keys) => `Nube Kumo: ${units} unidad(es), claves de ${keys} obtenidas.`,
    cloudLogin: 'Nube Kumo: la cuenta es rechazada, compruebe el correo y la contraseña.',
    cloudFailed:
      'Nube Kumo: no se han podido obtener las claves (servicio inaccesible o modificado).',
    ignored: (list) => `Direcciones ignoradas: ${list}.`,
    ignoredKeys: (count) =>
      `${count} clave(s) ignorada(s): formato esperado IP,contraseña,número crypto.`,
  },
};

/** The report shown under the "Search" button, in every language. */
export function searchMessage(summary) {
  return Object.fromEntries(
    Object.entries(SEARCH_TEXT).map(([language, text]) => [language, searchReport(summary, text)]),
  );
}

const listOf = (hosts) =>
  `${hosts.slice(0, MAX_LISTED).join(', ')}${hosts.length > MAX_LISTED ? '…' : ''}`;

function searchReport(summary, text) {
  const { devices, silentHosts, keylessHosts, cloud, invalidHosts, invalidKeys, hostCount } =
    summary;
  const lines = [];
  if (hostCount === 0) {
    lines.push(text.noHost);
  }
  if (devices.length > 0) {
    const reachable = devices.filter((device) => device.reachable).length;
    lines.push(text.count(devices.length, reachable));
    const list = devices
      .slice(0, MAX_LISTED)
      .map(
        ({ name, host, reachable: up }) => `${name} (${host}${up ? '' : `, ${text.unreachable}`})`,
      );
    lines.push(`${list.join(', ')}${devices.length > MAX_LISTED ? '…' : '.'}`);
  }
  if (silentHosts.length > 0) {
    lines.push(text.noAnswer(listOf(silentHosts)));
  }
  if (keylessHosts.length > 0) {
    lines.push(text.noKey(listOf(keylessHosts)));
  }
  if (cloud?.status === 'ok') {
    lines.push(text.cloud(cloud.units, cloud.keys));
  } else if (cloud?.status === 'login') {
    lines.push(text.cloudLogin);
  } else if (cloud?.status === 'failed') {
    lines.push(text.cloudFailed);
  }
  if (invalidHosts.length > 0) {
    lines.push(text.ignored(invalidHosts.slice(0, 3).join(', ')));
  }
  if (invalidKeys > 0) {
    lines.push(text.ignoredKeys(invalidKeys));
  }
  return lines.join(' ');
}
