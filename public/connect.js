const address = location.origin + "/mcp";
const $ = (id) => document.getElementById(id);
$("address").textContent = address;
$("command").textContent =
  "claude mcp add --transport http geultarae " + address;
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(address);
    $("status").textContent = "주소를 복사했어요.";
  } catch {
    getSelection().selectAllChildren($("address"));
    $("status").textContent = "주소를 길게 누르거나 선택해서 복사해 주세요.";
  }
};
