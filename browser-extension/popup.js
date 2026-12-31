const SUPABASE_URL = 'https://jokibcrltlzxhqireiiu.supabase.co/rest/v1/rpc/log_media_stream';
const ANON_KEY = 'sb_publishable_ZLflwJPzbGJrv_XqE24JhQ_2iYB09mh';
const RESTRICTED_URL_RE = /^(chrome|edge|brave|opera|vivaldi|about|moz-extension|chrome-extension|view-source|devtools):/i;

const keyInputContainer = document.getElementById('keyInputContainer');
const keySavedContainer = document.getElementById('keySavedContainer');
const apiKeyInput = document.getElementById('apiKeyInput');
const statusDiv = document.getElementById('status');

function showInputState() {
    keyInputContainer.classList.remove('hidden');
    keySavedContainer.classList.add('hidden');
}

function showSavedState() {
    keyInputContainer.classList.add('hidden');
    keySavedContainer.classList.remove('hidden');
}

chrome.storage.local.get(['userApiKey'], (result) => {
    if (result.userApiKey) {
        apiKeyInput.value = result.userApiKey;
        showSavedState();
    } else {
        showInputState();
    }
});

document.getElementById('saveKeyBtn').addEventListener('click', () => {
    const key = apiKeyInput.value.trim();

    if (!key) {
        statusDiv.innerText = "Please enter a key.";
        statusDiv.style.color = "#f44336";
        return;
    }

    chrome.storage.local.set({ userApiKey: key }, () => {
        statusDiv.innerText = "API Key Saved!";
        statusDiv.style.color = "#4caf50";
        showSavedState();
    });
});

document.getElementById('changeKeyBtn').addEventListener('click', () => {
    showInputState();
    statusDiv.innerText = "Waiting...";
    statusDiv.style.color = "#a0a0a0";
});

document.getElementById('logBtn').addEventListener('click', async () => {
    const storageData = await chrome.storage.local.get(['userApiKey']);
    const API_KEY = storageData.userApiKey;

    if (!API_KEY) {
        statusDiv.innerText = "Please set your API Key first.";
        statusDiv.style.color = "#f44336";
        showInputState();
        return;
    }

    statusDiv.innerText = "Beaming to server...";
    statusDiv.style.color = "#a0a0a0";

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];

    if (!tab?.id) {
        statusDiv.innerText = "Error: No active tab.";
        statusDiv.style.color = "#f44336";
        showNotification("Error", "No active browser tab found.");
        return;
    }

    if (RESTRICTED_URL_RE.test(tab.url || "")) {
        statusDiv.innerText = "Cannot log from a browser system page.";
        statusDiv.style.color = "#f44336";
        showNotification("Logging Failed", "Cannot log from a browser system page.");
        return;
    }

    let scraped;
    try {
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js']
        });
        scraped = results?.[0]?.result;
    } catch (error) {
        console.error("Script injection failed:", error);
        statusDiv.innerText = "Error: Cannot access this page.";
        statusDiv.style.color = "#f44336";
        showNotification("Connection Error", "Could not read the current tab. Refresh and try again.");
        return;
    }

    if (!scraped?.ok) {
        const message = scraped?.message || "Could not find anime title on this page.";
        statusDiv.innerText = "Failed.";
        statusDiv.style.color = "#f44336";
        showNotification("Logging Failed", message);
        return;
    }

    const { rawTitle, showName, episode } = scraped;

    let totalEpisodes = null;
    try {
        const fetchAniListEpisodes = async (q) => {
            let aniResponse = await fetch('https://graphql.anilist.co', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({
                    query: 'query($search: String){ Page(page: 1, perPage: 6){ media(search: $search, type: ANIME, sort: SEARCH_MATCH){ episodes } } }',
                    variables: { search: q.normalize('NFD').replace(/[\u0300-\u036f]/g, '') }
                })
            });
            let aniData = await aniResponse.json();
            return aniData?.data?.Page?.media?.[0]?.episodes || null;
        };

        totalEpisodes = await fetchAniListEpisodes(showName);
        if (!totalEpisodes && /['\u2018\u2019`´]/.test(showName)) {
            totalEpisodes = await fetchAniListEpisodes(showName.replace(/'/g, '\u2019'));
        }
    } catch (e) {
        console.log("AniList API failed, proceeding without total episodes.");
    }

    try {
        let supabaseResponse = await fetch(SUPABASE_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': ANON_KEY,
                'Authorization': `Bearer ${ANON_KEY}`
            },
            body: JSON.stringify({
                p_api_key: API_KEY,
                p_raw_title: rawTitle,
                p_show_name: showName,
                p_episode: episode,
                p_total_episodes: totalEpisodes
            })
        });

        if (supabaseResponse.ok) {
            statusDiv.innerText = "Success!";
            statusDiv.style.color = "#4caf50";
            showNotification("Successfully Logged!", showName);
        } else {
            let err = await supabaseResponse.text();
            console.error("Supabase Error:", err);
            statusDiv.innerText = "Failed.";
            statusDiv.style.color = "#f44336";
            showNotification("Logging Failed", "Database rejected the request.");
        }
    } catch (error) {
        console.error("Network Error:", error);
        statusDiv.innerText = "Failed.";
        statusDiv.style.color = "#f44336";
        showNotification("Logging Failed", "Network Error. Check Supabase connection.");
    }
});

function showNotification(title, message) {
    chrome.notifications.create({
        type: 'basic',
        iconUrl: 'icon.png',
        title: title,
        message: message
    });
}
