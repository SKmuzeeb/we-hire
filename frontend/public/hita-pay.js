// HITA payment page (see hita-pay.html). Phones: Cashfree "UPI app" buttons open PhonePe / Google Pay /
// Paytm directly with the amount filled in. Laptops: a UPI QR. Cashfree confirms the payment; this page
// then sends the buyer back to HITA, which checks with Cashfree and adds the credits.
;(function () {
  var HITA = 'https://hita-50047470751.development.catalystappsail.in'
  var params = new URLSearchParams(window.location.search)
  var session = params.get('s') || ''
  var order = params.get('o') || ''
  var mode = params.get('m') === 'sandbox' ? 'sandbox' : 'production'
  var amount = params.get('a') || ''
  var what = params.get('p') || ''
  var $ = function (id) { return document.getElementById(id) }
  var show = function (id, on) { $(id).classList.toggle('hidden', !on) }
  var validOrder = /^hita_[A-Z0-9]{8}$/.test(order)
  var returnUrl = HITA + '/billing' + (validOrder ? '?cf_order=' + encodeURIComponent(order) : '')
  $('back').href = returnUrl

  if (/^\d{1,6}(\.\d{1,2})?$/.test(amount)) $('amount').textContent = '₹' + amount
  if (what && what.length <= 80) $('what').textContent = what

  function fail(message) {
    $('error').textContent = message
    show('error', true)
    show('waiting', false)
  }
  function finished() {
    show('phone', false); show('qr-box', false); show('waiting', false); show('error', false); show('done', true)
    setTimeout(function () { window.location.replace(returnUrl) }, 900)
  }
  // Cashfree reports how the attempt ended; HITA still confirms with Cashfree itself.
  function handle(result) {
    if (result && result.error) {
      var m = result.error.message || 'The payment did not go through. No money was taken — try again.'
      return fail(m)
    }
    if (result && (result.paymentDetails || result.redirect === false)) return finished()
    finished()
  }

  if (!/^session_[A-Za-z0-9_-]{10,600}$/.test(session) || !validOrder) return fail('This payment link is not valid. Go back to HITA and tap Buy again.')
  if (typeof window.Cashfree !== 'function') return fail('The payment service could not be reached. Check your connection and try again.')
  var cf = window.Cashfree({ mode: mode })

  var phone = (window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 1024) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  var qrStarted = false

  function startQr() {
    if (qrStarted) return
    qrStarted = true
    show('qr-box', true)
    var qr = cf.create('upiQr', { values: { size: '220px' } })
    qr.on('ready', function () { show('qr-spin', false) })
    qr.on('loaderror', function () { show('qr-spin', false); fail('The QR could not be loaded. Use Card / net banking or try again.') })
    qr.mount('#qr')
    cf.pay({ paymentMethod: qr, paymentSessionId: session }).then(handle, function (e) { fail(e.message) })
  }

  function startApps() {
    show('phone', true)
    var apps = [
      { id: 'phonepe', label: 'PhonePe' },
      { id: 'gpay', label: 'Google Pay' },
      { id: 'paytm', label: 'Paytm' },
      { id: 'web', label: 'Other UPI app' },
    ]
    var unavailable = 0
    apps.forEach(function (app) {
      var button = cf.create('upiApp', {
        values: { upiApp: app.id, buttonText: 'Pay with ' + app.label, buttonIcon: true },
        style: { base: { fontSize: '16px', fontWeight: '600', fontFamily: 'Inter, system-ui, sans-serif', color: '#0f172a', backgroundColor: 'transparent', border: '0' } },
      })
      button.on('loaderror', function () {
        unavailable++
        var box = $('app-' + app.id)
        if (box) box.remove()
        if (unavailable >= apps.length) show('no-apps', true)
      })
      button.on('click', function () {
        show('error', false)
        show('waiting', true)
        cf.pay({ paymentMethod: button, paymentSessionId: session }).then(handle, function (e) { fail(e.message) })
      })
      button.mount('#app-' + app.id)
    })
  }

  $('show-qr').addEventListener('click', function () { startQr(); $('show-qr').classList.add('hidden') })
  // Cards, net banking and everything else: Cashfree's full checkout page, then back to HITA.
  $('other').addEventListener('click', function () {
    cf.checkout({ paymentSessionId: session, redirectTarget: '_self' }).then(function (r) { if (r && r.error) fail(r.error.message || 'Could not open card payment.') })
  })

  if (phone) startApps()
  else startQr()
})()
