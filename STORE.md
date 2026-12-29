# Getting Crazy jungle on the Meta store

Meta changes its rules, so check each step against https://developers.meta.com/horizon/ before relying on it. Meta decides whether a game is accepted.

## Done
- [x] The game runs outside claude.ai, with its own multiplayer server
- [x] Web app manifest and icons, which packaging needs
- [x] Draft privacy page (`/privacy.html`)
- [x] Online at https://crazy-jungle.onrender.com
- [x] Opens in VR on a headset
- [x] First Quest app built and signed (version 1.0.0), settings in `quest/twa-manifest.json`
- [x] Site linked to the app with `public/.well-known/assetlinks.json`

## To do
- [ ] Install the app on a headset (needs developer mode) and play every mode. Check comfort, and a steady frame rate
- [ ] Add a contact address to `public/privacy.html` and check every statement in it
- [ ] Create and verify a Meta developer account (the owner does this)
- [ ] Put the app id Meta gives you in `quest/twa-manifest.json` (`applicationId`) if the store needs it, then rebuild. Raise `appVersionCode` for every upload
- [ ] Keep the signing key safe and out of this repository. Losing it can mean losing the ability to update the app
- [ ] Store pictures, trailer and age rating. The game has guns, blood and monsters that tear off limbs, so answer the rating questions with that in mind
- [ ] Submit for review (the owner does this)

## Draft store text

**Short:** Be a gorilla or a monkey: climb, jump and battle with friends.

**Long:** Swing your arms to run, jump and climb through Crazy jungle. Pick your animal, dress it up, and join friends with a private room code. Fight team battles across a muddy battlefield, a forest and an abandoned town, hide from the monster in the dark, or build anything you like in the sandbox. Turn on your microphone and your character's face copies how you talk.
