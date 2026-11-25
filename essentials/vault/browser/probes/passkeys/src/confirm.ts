const params = new URLSearchParams(location.search)
const id = params.get('id') ?? ''
const question = document.getElementById('question')
if (question) question.textContent = params.get('q') ?? ''

function answer(ok: boolean): void {
  chrome.runtime.sendMessage({ type: 'confirm', id, ok }).then(
    () => window.close(),
    () => window.close(),
  )
}

document.getElementById('allow')?.addEventListener('click', () => answer(true))
document.getElementById('deny')?.addEventListener('click', () => answer(false))
