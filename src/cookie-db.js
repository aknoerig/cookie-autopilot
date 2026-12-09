import { L } from './i18n.js';
// Kleine Liste bekannter Cookie-Namen. Zuordnung nur über den Namen – im Bericht als
// „bekannt als …“ gekennzeichnet, nicht als Gewissheit. Unbekannte bleiben unklassifiziert.
const DB = [
  // Einwilligung speichern (notwendig, damit die Seite deine Wahl kennt)
  [/^euconsent(-v2)?$/, 'Einwilligung', L('TCF-Einwilligungs-String (speichert deine Wahl)', 'TCF consent string (stores your choice)')],
  [/^(OptanonConsent|OptanonAlertBoxClosed)$/, 'Einwilligung', L('OneTrust: speichert deine Wahl', 'OneTrust: stores your choice')],
  [/^CookieConsent$/, 'Einwilligung', L('Cookiebot: speichert deine Wahl', 'Cookiebot: stores your choice')],
  [/^(consentUUID|consentDate|_sp_v1_.*|_sp_su|_sp_enable_dfp_personalized_ads)$/, 'Einwilligung', L('Sourcepoint: speichert deine Wahl', 'Sourcepoint: stores your choice')],
  [/^(uc_.*|_uc_.*)$/, 'Einwilligung', L('Usercentrics: speichert deine Wahl', 'Usercentrics: stores your choice')],
  [/^(didomi_token|euconsent_didomi)$/, 'Einwilligung', L('Didomi: speichert deine Wahl', 'Didomi: stores your choice')],
  [/^(__cmpconsent.*|__cmpcc.*|__cmpcvc.*|__cmpccx.*)$/, 'Einwilligung', L('consentmanager: speichert deine Wahl', 'consentmanager: stores your choice')],
  [/^(cookieyes-consent|cookielawinfo-.*|cmplz_.*|borlabs-cookie|BorlabsCookie)$/, 'Einwilligung', L('Cookie-Banner-Plugin: speichert deine Wahl', 'Cookie banner plugin: stores your choice')],
  [/^(addtl_consent|gdpr|gdpr_consent|cookie_consent|cookieconsent_status)$/, 'Einwilligung', L('speichert deine Wahl', 'stores your choice')],
  // Statistik / Analyse
  [/^(_ga|_ga_.*|_gid|_gat.*|__utm.)$/, 'Analyse', 'Google Analytics'],
  [/^(_pk_.*|MATOMO_SESSID)$/, 'Analyse', 'Matomo'],
  [/^(_hj.*)$/, 'Analyse', 'Hotjar'],
  [/^(_clck|_clsk|CLID|MUID)$/, 'Analyse', 'Microsoft Clarity / Bing'],
  [/^(s_cc|s_sq|s_vi|s_fid|AMCV_.*|AMCVS_.*|demdex|dextp)$/, 'Analyse', 'Adobe Analytics'],
  [/^(wt3_.*|wteid_.*|wt_.*)$/, 'Analyse', 'Mapp/Webtrekk'],
  [/^(ioam.*|i00)$/, 'Analyse', L('INFOnline (Reichweitenmessung)', 'INFOnline (audience measurement)')],
  [/^(_chartbeat.*|_cb|_cb_svref)$/, 'Analyse', 'Chartbeat'],
  // Werbung / Tracking (mehrdeutige Namen nur zusammen mit der Domain des Anbieters)
  [/^(_gcl_.*|__gads|__gpi|__eoi)$/, 'Werbung', 'Google Ads'],
  [/^(IDE|DSID|test_cookie|ar_debug)$/, 'Werbung', 'Google DoubleClick', /doubleclick\.net$/],
  [/^(NID|AEC|1P_JAR|SOCS)$/, 'Werbung', L('Google (u. a. Werbung)', 'Google (incl. advertising)'), /google\.[a-z.]+$/],
  [/^(_fbp|_fbc)$/, 'Werbung', 'Meta (Facebook)'],
  [/^(fr|datr|sb)$/, 'Werbung', 'Meta (Facebook)', /facebook\.com$/],
  [/^(_uetsid|_uetvid)$/, 'Werbung', 'Microsoft Advertising'],
  [/^(MUID|ANONCHK|SM)$/, 'Werbung', 'Microsoft / Bing', /(bing|clarity)\.(com|ms)$/],
  [/^(_ttp|_tt_enable_cookie)$/, 'Werbung', 'TikTok'],
  [/^(ttwid|tt_.*)$/, 'Werbung', 'TikTok', /tiktok\.com$/],
  [/^(li_.*|lidc|bcookie|UserMatchHistory|AnalyticsSyncHistory|bscookie)$/, 'Werbung', 'LinkedIn', /linkedin\.com$/],
  [/^(_pin_unauth|_pinterest_.*)$/, 'Werbung', 'Pinterest'],
  [/^__qca$/, 'Werbung', 'Quantcast'],
  [/^mc$/, 'Werbung', 'Quantcast', /quantserve\.com$/],
  [/^(cto_.*|criteo.*)$/, 'Werbung', 'Criteo'],
  [/^uid$/, 'Werbung', 'Criteo', /criteo\.com$/],
  [/^_rdt_uuid$/, 'Werbung', 'Reddit'],
  [/^(personalization_id|guest_id|guest_id_ads|guest_id_marketing|muc_ads)$/, 'Werbung', 'X (Twitter)', /(twitter|x)\.com$/],
  [/^(uuid2|anj|icu|XANDR_PANID)$/, 'Werbung', 'Xandr (Microsoft)', /adnxs\.com$/],
  [/^(TDID|TDCPM|TTDOptOut)$/, 'Werbung', 'The Trade Desk', /adsrvr\.org$/],
  [/^(KRTBCOOKIE_.*|PugT|KADUSERCOOKIE)$/, 'Werbung', 'PubMatic', /pubmatic\.com$/],
  [/^(tuuid|tuuid_lu|c)$/, 'Werbung', 'Bidswitch', /bidswitch\.net$/],
  [/^(A3|IDSYNC|B)$/, 'Werbung', 'Yahoo', /yahoo\.com$/],
  [/^(_cc_id|panoramaId.*)$/, 'Werbung', 'Lotame / Panorama ID'],
  [/^(id5.*|ID5.*)$/, 'Werbung', L('ID5 (ID-Abgleich)', 'ID5 (ID matching)')],
  [/^(_lr_.*)$/, 'Werbung', 'LiveRamp'],
  [/^(_sharedid|_pubcid|__uid2_.*)$/, 'Werbung', L('Werbe-ID (Prebid/UID2)', 'Advertising ID (Prebid/UID2)')],
];

export function classifyCookie(name, domain = '') {
  const d = domain.replace(/^\./, '');
  for (const [re, category, label, domainRe] of DB) {
    if (re.test(name) && (!domainRe || domainRe.test(d))) return { category, label };
  }
  return null;
}
