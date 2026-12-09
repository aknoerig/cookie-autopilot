// Domain lists for run.mjs, e.g.: node run.mjs accept,reject @eu
// Picked by hand: large, heavily visited sites per region (not an exact ranking).
// US sites show banners too because the test runs from Germany (GDPR).
export const LISTS = {
  de: ['amazon.de', 'bild.de', 'google.de', 'kleinanzeigen.de', 't-online.de', 'idealo.de', 'otto.de', 'ardmediathek.de',
    'chefkoch.de', 'ebay.de', 'rewe.de', 'bahn.de', 'tagesschau.de', 'tripadvisor.de', 'wetteronline.de', 'kicker.de', 'mobile.de',
    'zalando.de', 'berlin.de', 'n-tv.de', 'immobilienscout24.de', 'mediamarkt.de', 'zdf.de', 'chip.de', 'dm.de'],
  // Europe without Germany: the largest news, classifieds and shopping sites per country
  eu: ['bbc.co.uk', 'theguardian.com', 'dailymail.co.uk', 'lemonde.fr', 'leboncoin.fr', 'orange.fr', 'lefigaro.fr',
    'francetvinfo.fr', 'corriere.it', 'repubblica.it', 'subito.it', 'elpais.com', 'marca.com', 'elmundo.es', 'idealista.com',
    'nu.nl', 'marktplaats.nl', 'bol.com', 'onet.pl', 'allegro.pl', 'wp.pl', 'derstandard.at', 'orf.at', '20min.ch', 'booking.com'],
  us: ['google.com', 'youtube.com', 'facebook.com', 'amazon.com', 'reddit.com', 'yahoo.com', 'instagram.com', 'bing.com',
    'linkedin.com', 'msn.com', 'x.com', 'ebay.com', 'cnn.com', 'nytimes.com', 'espn.com', 'weather.com', 'walmart.com', 'imdb.com',
    'microsoft.com', 'apple.com', 'foxnews.com', 'twitch.tv', 'netflix.com', 'paypal.com', 'zillow.com'],
};
