// Domain-Listen für run.mjs. Aufruf z. B.: node run.mjs accept,reject @eu
// Von Hand ausgewählt: große, viel besuchte Seiten je Region (keine exakte Rangliste).
// Banner erscheinen auch auf US-Seiten, weil der Test aus Deutschland läuft (DSGVO).
export const LISTS = {
  de: ['amazon.de', 'bild.de', 'google.de', 'kleinanzeigen.de', 't-online.de', 'idealo.de', 'otto.de', 'ardmediathek.de',
    'chefkoch.de', 'ebay.de', 'rewe.de', 'bahn.de', 'tagesschau.de', 'tripadvisor.de', 'wetteronline.de', 'kicker.de', 'mobile.de',
    'zalando.de', 'berlin.de', 'n-tv.de', 'immobilienscout24.de', 'mediamarkt.de', 'zdf.de', 'chip.de', 'dm.de'],
  // Europa ohne Deutschland: je Land die größten Nachrichten-, Kleinanzeigen- und Shopping-Seiten
  eu: ['bbc.co.uk', 'theguardian.com', 'dailymail.co.uk', 'lemonde.fr', 'leboncoin.fr', 'orange.fr', 'lefigaro.fr',
    'francetvinfo.fr', 'corriere.it', 'repubblica.it', 'subito.it', 'elpais.com', 'marca.com', 'elmundo.es', 'idealista.com',
    'nu.nl', 'marktplaats.nl', 'bol.com', 'onet.pl', 'allegro.pl', 'wp.pl', 'derstandard.at', 'orf.at', '20min.ch', 'booking.com'],
  us: ['google.com', 'youtube.com', 'facebook.com', 'amazon.com', 'reddit.com', 'yahoo.com', 'instagram.com', 'bing.com',
    'linkedin.com', 'msn.com', 'x.com', 'ebay.com', 'cnn.com', 'nytimes.com', 'espn.com', 'weather.com', 'walmart.com', 'imdb.com',
    'microsoft.com', 'apple.com', 'foxnews.com', 'twitch.tv', 'netflix.com', 'paypal.com', 'zillow.com'],
};
