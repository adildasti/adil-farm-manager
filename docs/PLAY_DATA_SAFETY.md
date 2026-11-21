# Google Play – Data safety worksheet (DRAFT)

Prepared from what the app's code actually does. **Re-check it whenever you add a feature, SDK or server.**
It is guidance, not legal advice, and Play's form wording changes: confirm each answer in Play Console before submitting.
Items marked **VERIFY** depend on a decision only you can make.

## 1. What the code does (evidence)

| Fact | Where to check |
|---|---|
| No analytics, ads, crash-reporting or tracking SDKs (no Firebase, Sentry, AdMob, Analytics) | search the source; `package.json` has only Capacitor plugins |
| Farm data lives in IndexedDB + a localStorage mirror on the device | `app.js` (`AFM_DB_NAME`, mirror logic) |
| AI assistant sends farm name, location name, up to 8 fields (name/location/acres/soil), recent activities and a Khata (ledger) summary to the chosen provider, with the user's own API key | `ai-intelligence.js` (`buildFarmContext`, `callAI`) |
| AI providers: Google Gemini, Groq, DeepSeek, Anthropic, custom endpoint | `settings.js` (`AI_PROVIDERS`) |
| Weather sends latitude/longitude (default area, or device location on request) to Open-Meteo | `settings.js`, `app.js` |
| Market/fuel/currency data fetched from third-party sites, partly via public relay services; no farm data in those requests | `market-intelligence.js` |
| GeoMeasure loads map tiles (Esri, Google, OSM, OpenTopoMap) and place search (Nominatim); GPS used on-device | `geomeasure.html` |
| Optional Supabase sync (sign-in + a snapshot of the **entire farm state** incl. attached photos, owner name and saved farm latitude/longitude) – **not live until you deploy a project** | `cloud-sync.js` (`snapshotEnvelope`), `supabase/migrations/` |
| API keys excluded from backups; backups are unencrypted JSON | `FIXES.md`, e2e test "backup does NOT contain API keys" |
| Permissions: INTERNET, CAMERA, ACCESS_COARSE/FINE_LOCATION, storage (legacy, capped by SDK level) | `AndroidManifest.xml` |

## 2. Form answers

### Data collection and security
| Question | Suggested answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** (optional features send data off the device) |
| Is all of the user data collected by your app encrypted in transit? | **Yes** (all requests use HTTPS; the app rejects non-HTTPS Supabase URLs) |
| Do you provide a way for users to request that their data is deleted? | **Yes if you enable cloud sync** (publish a deletion email/process, see policy section 5). If you ship without cloud sync, the data is local only and the user deletes it by uninstalling. **VERIFY** |

### Data types (declare each as *optional*, user-initiated; none are "required")
| Play data type | Declare? | Why / when | Purpose |
|---|---|---|---|
| **Location – Precise** | Yes | Device GPS coordinates sent to Open-Meteo for weather when the user taps "use my location" | App functionality |
| **Location – Approximate** | Yes | Default/entered area coordinates sent for weather; saved farm coordinates in the cloud snapshot | App functionality |
| **Personal info – Name** | Yes | Farm, party and partner names inside AI prompts; owner name in the cloud snapshot | App functionality |
| **Personal info – Email address** | Only if cloud sync is live | Supabase sign-in | Account management |
| **Financial info – Other financial info** | Yes | Ledger/Khata summaries in AI prompts and in the cloud snapshot | App functionality |
| **App activity – Other user-generated content** | Yes | Activities and records in AI prompts and the cloud snapshot | App functionality |
| **Photos and videos** | Yes (when cloud sync is live) | The cloud snapshot is a copy of the whole farm state (`snapshotEnvelope()` in `cloud-sync.js`), which includes photos attached to activities | App functionality |
| Device or other IDs, Web browsing, Contacts, Health, Messages | No | Not collected | |

### Sharing
Play counts sending data to a third party as "sharing", with an exemption for service providers acting on your behalf under contract.
- **AI providers** (Google, Groq, DeepSeek, Anthropic, custom) receive data the **user** chooses to send with the **user's own key**. The conservative answer is to declare it as shared for *App functionality*. **VERIFY** with Play's current definition of "service provider".
- **Open-Meteo / map and market services** receive coordinates or ordinary web requests. Declare location as shared for *App functionality* unless you decide they qualify as service providers.

## 3. Other Play Console declarations

| Item | Suggested answer |
|---|---|
| Privacy policy URL | Host `docs/privacy-policy.html` over HTTPS and paste the URL (fill in the `[PLACEHOLDERS]` first) |
| Ads | **No** |
| Target audience | **18 and over** (business tool; not for children) |
| App access | All functionality available without sign-in (cloud sync is optional) |
| Financial features | App records loans/payments between people but does not lend, hold or transfer money. Likely "no financial features", but read Play's current financial-features definitions. **VERIFY** |
| Location permission | Foreground only; justification: weather for the user's farm and GeoMeasure field mapping |
| Camera permission | Attach photos to records |
| Storage | Saves user-created exports/backups |
| News app / Government app / Health app | No |

## 4. Known gaps to fix before relying on these answers

1. The app has **no app lock** and **unencrypted backups**; the policy says so honestly. Fixing them is on the roadmap.
2. Market data goes through **public relay services** you do not control. Consider removing them or making that feature opt-in.
3. The package ID is still `com.adilfarm.manager`. Change it before the first Play upload; it cannot be changed afterwards.
