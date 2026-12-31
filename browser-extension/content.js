(() => {
  let target = document.querySelector('.linetitle3');
  if (!target) {
    return { ok: false, message: 'Could not find anime title on this page.' };
  }

  let rawTitle = target.innerText
    .replace(/"/g, '')
    .replace(/[\u2018\u2019`´']/g, "'")
    .replace(/\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!rawTitle) {
    return { ok: false, message: 'Could not find anime title on this page.' };
  }

  let showName = rawTitle;
  let episode = 0;

  let match = rawTitle.match(/(.*)\s+Episode\s+(\d+)/i);
  if (match) {
    showName = match[1].trim();
    episode = parseInt(match[2], 10);
  }

  return { ok: true, rawTitle, showName, episode };
})();
