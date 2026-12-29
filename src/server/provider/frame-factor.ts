// Both the head-loaded and body-loaded frame templates initialize on DOM ready.
// Keep the challenge, OTP and assertion inside the partitioned frame.
export const factorScript = `
document.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('factor-form');
  if (!form) return;
  const otp = form.querySelector('.otp');
  const field = otp.querySelector('input');
  const key = form.querySelector('.factor-key');
  const header = form.querySelector('.factor-method');
  const label = header.querySelector('strong');
  const change = header.querySelector('button');
  const verify = form.querySelector('[type=submit]');
  const stop = form.querySelector('[data-stop]');
  const status = form.querySelector('[role=status]');
  const retry = form.querySelector('[data-retry]');
  const policy = document.permissionsPolicy || document.featurePolicy;
  const capable = window.isSecureContext && navigator.credentials?.get &&
    window.PublicKeyCredential?.parseRequestOptionsFromJSON &&
    PublicKeyCredential.prototype.toJSON && policy?.allowsFeature?.('publickey-credentials-get');
  let pending;
  let available = [];
  let method;
  function reset() {
    pending?.abort();
    pending = undefined;
    field.value = '';
    field.dispatchEvent(new Event('input',{bubbles:true}));
    stop.hidden = true;
    verify.disabled = false;
    verify.textContent = '验证';
    change.disabled = false;
  }
  function show(next) {
    reset();
    method = next;
    header.hidden = verify.hidden = !next;
    status.hidden = !!next;
    if (!next) status.textContent = '当前没有可用的验证方式。请换用支持安全密钥的浏览器，或到 SEER 的「登录与安全」检查设置。';
    const securityKey = method === 'SecurityKey';
    key.hidden = !securityKey;
    otp.hidden = field.disabled = method !== 'OTP';
    label.textContent = securityKey ? '安全密钥' : '一次性密码';
    change.hidden = available.length < 2;
    change.textContent = securityKey ? '改用一次性密码' : '改用安全密钥';
  }
  async function query(action,signal) {
    const body = new URLSearchParams({ flow: form.elements.flow.value, action });
    if (form.elements.ticket) body.set('ticket', form.elements.ticket.value);
    const res = await fetch('/api/v1/frame', {
      method:'POST', credentials:'same-origin', redirect:'error', cache:'no-store', body,
      signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
    });
    if (!res.ok) throw new Error('unavailable');
    return res.json();
  }
  async function load() {
    const controller = new AbortController();
    pending = controller;
    retry.disabled = true;
    status.textContent = '正在检查可用的验证方式…';
    try {
      const data = await query('factor-methods',controller.signal);
      if (controller.signal.aborted) return;
      available = data.methods.filter(item=> item === 'OTP' || (item === 'SecurityKey' && capable));
      retry.hidden = true;
      show(available[0]);
    } catch {
      if (!controller.signal.aborted) {
        retry.hidden = false;
        status.textContent = '无法获取验证方式。请重试或重新登录。';
      }
    } finally {
      retry.disabled = false;
    }
  }
  change.addEventListener('click',()=>{
    show(available.find(item=>item!==method));
    (method==='OTP'?field:verify).focus();
  });
  retry.addEventListener('click',load);
  stop.addEventListener('click',()=>{
    reset();
    status.hidden = false;
    status.textContent = '安全密钥验证已取消。';
    verify.focus();
  });
  document.addEventListener('click',event=>{
    if (event.target.closest('[data-show],[data-reload],.close') && method) reset();
  },true);
  window.addEventListener('pagehide',reset);
  form.addEventListener('submit',async event=>{
    if (method==='OTP' && !pending) return;
    event.preventDefault();
    event.stopPropagation();
    if (pending || method!=='SecurityKey' || document.body.hasAttribute('aria-busy')) return;
    const controller = new AbortController();
    pending=controller;
    const signal=controller.signal;
    verify.disabled=change.disabled=true;
    verify.textContent='正在等待…';
    stop.hidden=false;
    status.hidden=true;
    try {
      const {id,options}=await query('factor-options',signal);
      signal.throwIfAborted();
      const publicKey=PublicKeyCredential.parseRequestOptionsFromJSON(options);
      const credential=await navigator.credentials.get({publicKey,signal});
      signal.throwIfAborted();
      if (!credential || form.closest('section').hidden) return;
      const response=credential.toJSON();
      if (response.response.userHandle===null) delete response.response.userHandle;
      const assertion=JSON.stringify({id,response});
      form.addEventListener('formdata',event=>{
        event.formData.delete('code');
        event.formData.set('securityKey',assertion);
      },{once:true});
      document.body.setAttribute('aria-busy','true');
      HTMLFormElement.prototype.submit.call(form);
    } catch(error) {
      if (signal.aborted) return;
      reset();
      if (error.name==='SecurityError'||error.name==='NotSupportedError') {
        available=available.filter(item=>item!=='SecurityKey');
        show(available[0]);
        if (!method) return;
        status.textContent='安全密钥暂不可用，已切换到一次性密码。请输入验证器中的 6 位数字。';
      } else status.textContent='安全密钥验证未完成，请重试或选择其他可用方式。';
      status.hidden=false;
    }
  });
  load();
});
`;
