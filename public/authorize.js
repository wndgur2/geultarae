const $ = (id) => document.getElementById(id);
const request = Object.fromEntries(new URLSearchParams(location.search));
delete request.allow;
let user = "";

async function api(path, data) {
  const res = await fetch("/api/" + path, {
    method: "POST",
    headers: { "X-Yeobaek": "1" },
    body: JSON.stringify(data),
  });
  const value = await res.json();
  if (!res.ok) throw Error(value.error);
  return value;
}
async function show() {
  const app = await api("authorize", request);
  user = app.user;
  $("host").textContent = app.local ? "이 컴퓨터의 앱" : app.host;
  $("name").textContent = app.name;
  $("named").hidden = !app.name;
  $("local").hidden = !app.local;
  $("user").textContent = user;
  $("login").hidden = !!user;
  $("consent").hidden = !user;
  $("request").hidden = false;
}
// Runs one action at a time and shows why it failed.
async function run(action) {
  const buttons = document.querySelectorAll("button");
  $("error").textContent = "";
  for (const b of buttons) b.disabled = true;
  try {
    await action();
  } catch (e) {
    $("error").textContent = e.message;
  }
  for (const b of buttons) b.disabled = false;
}
async function answer(allow) {
  // Another tab may have changed the account since it was shown.
  const { user: current } = await api("authorize", request);
  if (allow && current !== user) {
    await show();
    throw Error("로그인한 계정이 바뀌었어요. 확인하고 다시 눌러 주세요.");
  }
  const { redirect } = await api("authorize", {
    ...request,
    allow,
    agreed: allow,
  });
  location.replace(redirect);
}
$("login").onsubmit = (e) => {
  e.preventDefault();
  const form = e.target;
  run(async () => {
    await api("login", Object.fromEntries(new FormData(form)));
    form.reset();
    await show();
  });
};
$("consent").onsubmit = (e) => {
  e.preventDefault();
  run(() => answer(true));
};
$("deny").onclick = () => run(() => answer(false));
$("switch").onclick = () =>
  run(async () => {
    await api("logout", {});
    await show();
  });
// Someone who signed up in another tab comes back signed in.
addEventListener("focus", () => {
  if (!$("login").hidden && !$("login").contains(document.activeElement))
    run(show);
});
run(show);
