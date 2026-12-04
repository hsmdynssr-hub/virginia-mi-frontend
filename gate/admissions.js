(async () => {
  "use strict";
  const mode = document.body.dataset.gateMode;
  let reviewMode = mode === "reviewer",
    gateCompany = 0;
  const $ = (id) => document.getElementById(id),
    esc = (v) =>
      String(v ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      );
  const kinds = {
    SUPPLIER: "توريد مورد",
    SAMPLE: "عينات",
    INTERNAL_TRANSFER: "نقل داخلي — إدريس",
    PRODUCT_EXIT: "خروج منتجات",
  };
  const kindLabel = (kind) =>
    ({ VISIT: "زيارة", MAINTENANCE: "صيانة" })[kind] || kinds[kind];
  const statuses = {
    PENDING: "بانتظار المتابعة",
    APPROVED: "معتمد — جاهز للتسجيل",
    REJECTED: "مرفوض",
    ADMITTED: "السيارة داخل الموقع",
    EXITED: "خرجت السيارة",
    DISPATCHED: "تم خروج الشحنة",
  };
  const fileStatuses = {
    WAITING_ARRIVAL: "محفوظ مع الطلب",
    WAITING_LINK: "محفوظ — انتظار تحديد إذن الاستلام",
    PENDING: "محفوظ — انتظار الإرسال إلى Odoo",
    FAILED: "محفوظ — يحتاج إعادة إرسال",
    SENT: "وصل إلى Odoo",
  };
  let selected = null,
    renderedId = null,
    rows = [],
    detailSignature = "",
    busy = false,
    generation = 0,
    installPrompt = null,
    previewDocument = null,
    createId = crypto.randomUUID();
  const keys = new Map(),
    objectUrls = new Set();
  const co = () => gateCompany;
  const api = "/gate/admissions";
  const stamp = (v) =>
    v ? new Date(v).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }) : "—";
  const badge = (row) =>
    `<span class="go-badge ${esc(row.status)}">${esc(statuses[row.status] || row.status)}</span>`;
  function message(value, type = "") {
    const node = $("goMessage");
    node.className = "go-notice " + type;
    node.textContent = value;
    node.hidden = !value;
  }
  function online() {
    if (!navigator.onLine)
      throw Error(
        "الاتصال غير متاح. الحركة لم تُحفظ؛ أعد المحاولة بعد الاتصال.",
      );
  }
  function key(action, payload) {
    const signature = JSON.stringify(payload),
      old = keys.get(action);
    if (old?.signature === signature) return old.id;
    const id = crypto.randomUUID();
    keys.set(action, { signature, id });
    return id;
  }
  async function get(path, params = {}) {
    online();
    return (await apiGet(api + path, { ...params, companyId: co() })).data;
  }
  async function post(path, payload = {}) {
    online();
    return (await apiPost(api + path, { ...payload, companyId: co() })).data;
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    setOffline();
    message("جارٍ تنفيذ الطلب…");
    try {
      await fn();
    } catch (error) {
      message(
        error.message ||
          "تعذر تأكيد الحفظ من الخادم؛ أعد المحاولة بنفس البيانات.",
        "error",
      );
    } finally {
      busy = false;
      if ($("goMessage").textContent === "جارٍ تنفيذ الطلب…") message("");
      setOffline();
    }
  }
  function setOffline() {
    const offline = !navigator.onLine;
    $("goOffline").hidden = !offline;
    document
      .querySelectorAll(".gate-online button")
      .forEach(
        (button) =>
          (button.disabled =
            busy || (offline && button.hasAttribute("data-save"))),
      );
  }
  if (!getToken() && !(await refreshBrowserSession())) {
    location.replace("../admin/login.html");
    return;
  }
  document.body.classList.add("gate-app");
  document.body.innerHTML =
    '<main class="gate-online"><p class="go-notice" role="status">جارٍ فتح مركز البوابة…</p></main>';
  const allowedResponse = await apiGet("/company-access/me");
  const companies = allowedResponse.data || allowedResponse.companies || [];
  const link = new URL(location.href);
  const preferredCompany = Number(
    link.searchParams.get("companyId") || getCompanyId(),
  );
  const allowedCompany =
    companies.find(
      (company) => Number(company.companyId) === preferredCompany,
    ) ||
    (!link.searchParams.has("companyId") && companies[0]);
  if (!allowedCompany)
    throw Error("لا توجد شركة مسموحة لهذا الحساب أو رابط الطلب غير متاح لك.");
  gateCompany = Number(allowedCompany.companyId);
  setCompanyId(gateCompany);
  const capabilities = await get("/capabilities");
  const linkedRequest = link.searchParams.has("request")
    ? await get("/" + link.searchParams.get("request"))
    : null;
  reviewMode =
    capabilities.canApprove &&
    (mode === "reviewer" ||
      !capabilities.canRegister ||
      (linkedRequest && linkedRequest.requestedBy !== capabilities.userId));
  if (!capabilities.canRegister && !capabilities.canApprove)
    throw Error("الحساب لا يملك صلاحية البوابة.");
  document.title = reviewMode ? "متابعة طلبات البوابة" : "بوابة الشركة";
  const content = `<div class="gate-online">
    <section class="go-top"><div><h2>${reviewMode ? "متابعة واعتماد البوابة" : "بوابة الشركة"}</h2><p>${reviewMode ? "راجع المورد والموقع والمستند المحدد قبل اتخاذ القرار." : "اكتب المورد والمنتج؛ المتابعة ترد بأمر الشراء، ثم استكمل بيانات الشحنة والصور."}</p><span class="go-updates" id="goUpdated">تحميل الطلبات…</span></div><div class="go-tools"><button type="button" id="goRefresh">تحديث</button><button type="button" id="goInstall">تثبيت التطبيق</button><a class="go-link" href="./index.html">مركز البوابة</a></div></section>
    <div id="goOffline" class="go-notice go-offline" role="status" hidden>الاتصال غير متاح. تسجيل الحركة يحتاج اتصالًا بالخادم.</div><div id="goMessage" class="go-notice" role="status" aria-live="polite" hidden></div>
    ${
      reviewMode
        ? ""
        : `<details class="go-card" id="goNew" open><summary>طلب رقم أمر شراء / حركة جديدة</summary><form id="goCreate"><div class="go-fields"><label>نوع الحركة<select id="goKind">${Object.entries(
            kinds,
          )
            .map(([id, name]) => `<option value="${id}">${name}</option>`)
            .join(
              "",
            )}</select></label><label>موقع البوابة<select id="goSite" required><option value="">اختر الموقع</option></select></label><label class="go-wide">اسم المورد أو جهة الشحنة<input id="goPartyName" required maxlength="250" placeholder="اكتب الاسم كما أبلغك المورد" autocomplete="off"></label><label class="go-wide">المنتج القادم<input id="goProductName" required maxlength="500" placeholder="اسم المنتج أو بيان المنتجات القادمة" autocomplete="off"></label><label class="go-match" id="goSamplePoField" hidden><input type="checkbox" id="goSamplePo">العينة مرتبطة بأمر شراء</label><div class="go-wide go-fields" id="goRoute" hidden><label>مصدر الشحنة<input id="goOrigin" maxlength="250"></label><label>وجهة الشحنة<input id="goDestination" maxlength="250"></label><p class="go-wide">الناقل: إدريس نقل. تبقى جهة البضاعة الأصلية مسجلة بصورة مستقلة.</p></div><label class="go-wide">ملاحظات البوابة<textarea id="goDescription" maxlength="1000" rows="2"></textarea></label></div><button class="primary" data-save type="submit">إرسال للمتابعة</button></form></details>`
    }
    <div class="go-layout"><section class="go-card go-request-list"><h3>${reviewMode ? "طلبات المتابعة" : "طلباتي فقط"}</h3><label>عرض الحالة<select id="goStatus"><option value="">جميع الحالات</option>${Object.entries(
      statuses,
    )
      .map(([id, name]) => `<option value="${id}">${name}</option>`)
      .join(
        "",
      )}</select></label><div class="go-list" id="goRequests"></div></section><section class="go-card" id="goDetail"><p class="go-empty">اختر طلبًا لعرض حالته.</p></section></div>
    ${reviewMode ? "" : `<details class="go-card" id="goInsidePanel"><summary>خروج سيارة بعد انتهاء الزيارة</summary><p class="go-meta">يُسجَّل الخروج على حركة الدخول الأصلية وبتوقيت الخادم.</p><div id="goInside" class="go-inside"></div></details>`}
  </div>`;
  document.body.innerHTML = `<main id="gateApp" data-role="${reviewMode ? "reviewer" : "operator"}">${content}</main>`;
  document
    .querySelector(".go-tools")
    .insertAdjacentHTML(
      "beforeend",
      '<button type="button" id="goBack" hidden>رجوع لطلباتي</button>',
    );
  $("goBack").onclick = () => {
    selected = null;
    renderedId = null;
    document.querySelector(".gate-online").classList.remove("go-focused");
    $("goBack").hidden = true;
    $("goDetail").innerHTML =
      '<p class="go-empty">اكتب طلبًا جديدًا أو افتح أحد طلباتك.</p>';
    const url = new URL(location.href);
    url.searchParams.delete("request");
    history.replaceState(null, "", url);
    $("goNew").open = true;
    renderRequests();
  };
  let visitId = crypto.randomUUID();
  if (!reviewMode)
    $("goNew").insertAdjacentHTML(
      "afterend",
      `<details class="go-card" id="goVisitPanel"><summary>تسجيل زيارة أو صيانة بدون شحنة</summary><form id="goVisit"><div class="go-fields"><label>نوع الزيارة<select id="goVisitKind"><option value="VISIT">زيارة</option><option value="MAINTENANCE">صيانة</option></select></label><label>موقع البوابة<select id="goVisitSite" required></select></label><label>اسم الزائر أو الفني<input id="goPerson" required maxlength="250"></label><label>الجهة أو شركة الصيانة<input id="goOrganization" maxlength="250"></label><label>المستضيف أو المسؤول<input id="goHost" required maxlength="250"></label><label>رقم السيارة إن وجدت<input id="goVisitPlate" maxlength="80"></label><label class="go-wide">سبب الزيارة أو أعمال الصيانة<textarea id="goReason" required maxlength="1000"></textarea></label></div><p>هذا المسار للزيارات والصيانة فقط. التوريدات والعينات والشحنات تمر بطلب واعتماد مستقل.</p><button type="submit" class="primary" data-save>تسجيل دخول الزائر</button></form></details>`,
    );
  function renderRequests() {
    $("goRequests").innerHTML =
      rows
        .map(
          (row) =>
            `<button class="go-request" data-mi-semantic-action="true" type="button" data-request="${esc(row.id)}" aria-pressed="${selected === row.id}"><strong>${esc(kindLabel(row.kind))} — ${esc(row.request.partyName)}</strong>${badge(row)}<small>${esc(row.request.siteName)} · ${esc(stamp(row.requestedAt))}</small></button>`,
        )
        .join("") || '<p class="go-empty">لا توجد طلبات في هذا العرض.</p>';
    document
      .querySelectorAll("[data-request]")
      .forEach(
        (button) =>
          (button.onclick = () => run(() => select(button.dataset.request))),
      );
    setOffline();
  }
  async function select(id) {
    selected = id;
    previewDocument = null;
    detailSignature = "";
    renderRequests();
    const row = await get("/" + id);
    if (selected === id) renderDetail(row);
  }
  function draft() {
    const form = $("goArrival");
    if (!form) return null;
    return {
      driverName: $("goDriver").value,
      vehiclePlate: $("goVehicle").value,
      paperReference: $("goPaper")?.value,
      items: [...document.querySelectorAll("[data-line]")].map((node) => ({
        lineId: node.dataset.line,
        matched: node.querySelector("[data-match]").checked,
        quantity: node.querySelector("[data-quantity]").value,
      })),
      sampleDescription: $("goSampleDescription")?.value,
      sampleQuantity: $("goSampleQuantity")?.value,
      sampleUnit: $("goSampleUnit")?.value,
    };
  }
  function restore(value) {
    if (!value || !$("goArrival")) return;
    $("goDriver").value = value.driverName;
    $("goVehicle").value = value.vehiclePlate;
    if ($("goPaper")) $("goPaper").value = value.paperReference || "";
    for (const line of value.items) {
      const node = [...document.querySelectorAll("[data-line]")].find(
        (n) => n.dataset.line === line.lineId,
      );
      if (!node) continue;
      node.querySelector("[data-match]").checked = line.matched;
      node.querySelector("[data-quantity]").value = line.matched
        ? node.querySelector("[data-quantity]").defaultValue
        : line.quantity;
      node.querySelector(".go-actual").hidden = line.matched;
    }
    for (const [id, key] of [
      ["goSampleDescription", "sampleDescription"],
      ["goSampleQuantity", "sampleQuantity"],
      ["goSampleUnit", "sampleUnit"],
    ])
      if ($(id)) $(id).value = value[key] || "";
  }
  function documentHtml(doc) {
    return `<div class="go-summary"><p>المورد / الجهة في Odoo: <strong>${esc(doc.partyName)}</strong></p><p>الموقع: ${esc(doc.siteName)}</p><p>أمر الشراء: <strong>${esc(doc.poReference || "—")}</strong></p><p>الإذن المحدد: <strong>${esc(doc.pickingReference || "انتظار تحديد إذن الاستلام")}</strong></p>${doc.source ? `<p>من: ${esc(doc.source)}</p><p>إلى: ${esc(doc.destination)}</p>` : ""}</div>`;
  }
  function lineHtml(lines, editable) {
    return `<div class="go-rows">${lines.map((line) => `<div class="go-line" ${editable ? `data-line="${line.lineId}"` : ""}><div><strong>${esc(line.name)}</strong><p>المرجعي: ${esc(line.quantity)} ${esc(line.unit)}</p></div>${editable ? `<div><label class="go-match"><input type="checkbox" data-match checked>الكمية مطابقة</label><label class="go-actual" hidden>الكمية الفعلية<input type="number" min="0" max="1000000000000" step="0.000001" data-quantity value="${esc(line.quantity)}"></label></div>` : ""}</div>`).join("")}</div>`;
  }
  function renderDetail(row) {
    if (!reviewMode) {
      document.querySelector(".gate-online").classList.add("go-focused");
      $("goBack").hidden = false;
    }
    const requestUrl = new URL(location.href);
    requestUrl.searchParams.set("request", row.id);
    requestUrl.searchParams.set("companyId", String(co()));
    history.replaceState(null, "", requestUrl);
    const savedDraft = renderedId === row.id ? draft() : null;
    renderedId = row.id;
    detailSignature = JSON.stringify([
      row.status,
      row.document,
      row.files,
      row.outbox,
      row.sample,
      row.enteredAt,
      row.exitedAt,
    ]);
    objectUrls.forEach((url) => URL.revokeObjectURL(url));
    objectUrls.clear();
    let html = `<h3>${esc(kindLabel(row.kind))} — ${esc(row.request.partyName)}</h3>${badge(row)}<p class="go-meta">${esc(row.request.siteName)} · طلب ${esc(row.requestedName)} · ${esc(stamp(row.requestedAt))}</p>${row.request.carrier ? `<p>الناقل: <strong>${esc(row.request.carrier)}</strong> — جهة البضاعة: ${esc(row.request.partyName)}<br>المسار: ${esc(row.request.origin)} ← ${esc(row.request.destination)}</p>` : ""}${row.request.description ? `<p>${esc(row.request.description)}</p>` : ""}`;
    if (row.request.productName)
      html += `<p class="go-notice"><strong>المنتج القادم كما أبلغت البوابة:</strong> ${esc(row.request.productName)}</p>`;
    html +=
      '<button type="button" id="goShare">نسخ رابط الطلب المشترك</button>';
    if (row.status === "PENDING")
      html += reviewMode
        ? `<form id="goReview"><div class="go-fields">${row.kind === "SUPPLIER" || (row.kind === "SAMPLE" && row.request.sampleWithPo) ? '<label>رقم أمر شراء Odoo للرد على البوابة<input id="goPo" placeholder="P00001" autocomplete="off"></label>' : ""}<label>رقم الإذن في Odoo<input id="goPickingRef" placeholder="WH/IN/00001 أو WH/OUT/00001" autocomplete="off"></label><label>اختيار إذن استلام من PO<select id="goPicking"><option value="">لم يحدد بعد</option></select></label></div><button type="button" id="goPreview" data-save>عرض المستند والتحقق</button><div id="goDocumentPreview"></div><label>سبب الرفض أو ملاحظة القرار<textarea id="goDecisionReason" maxlength="1000" rows="2"></textarea></label><div class="go-actions"><button type="submit" class="primary" data-save>اعتماد الطلب</button><button type="button" class="danger" id="goReject" data-save>رفض مع السبب</button></div></form>`
        : '<p class="go-notice">بانتظار قرار المتابعة. بيانات مستند الشحنة تظهر بعد الموافقة.</p>';
    if (row.status === "REJECTED")
      html += `<p class="go-notice error">سبب الرفض: ${esc(row.rejectionReason)}</p>`;
    if (
      row.document &&
      !row.document.nonGoodsVisit &&
      row.status !== "PENDING" &&
      row.status !== "REJECTED"
    )
      html += documentHtml(row.document);
    if (row.status === "APPROVED" && !reviewMode) {
      html += `<form id="goArrival">${lineHtml(row.document.lines, true)}${!row.document.lines.length ? '<div class="go-fields"><label>وصف العينة<input id="goSampleDescription" required maxlength="500"></label><label>الكمية الفعلية<input id="goSampleQuantity" type="number" min="0.000001" step="0.000001" required></label><label>وحدة العينة<input id="goSampleUnit" required maxlength="50"></label></div>' : ""}<div class="go-fields"><label>اسم السائق<input id="goDriver" required maxlength="180" autocomplete="off"></label><label>رقم السيارة<input id="goVehicle" required maxlength="80" autocomplete="off"></label>${row.kind === "PRODUCT_EXIT" ? '<label class="go-wide">رقم إذن التسليم الورقي<input id="goPaper" required maxlength="150"></label>' : ""}</div><p class="go-meta">يمكن تسجيل النقص أو الزيادة؛ اعتماد الاستلام المخزني يستكمل في دورة المخزون.</p><button class="primary" type="submit" data-save>${row.kind === "PRODUCT_EXIT" ? "إثبات خروج الشحنة" : "تسجيل دخول السيارة"}</button></form>`;
    }
    if (row.arrival) {
      html += `<p class="go-notice success">الحركة محفوظة على الخادم. ${esc(row.enteredAt ? "الدخول: " + stamp(row.enteredAt) : "الخروج: " + stamp(row.exitedAt))}</p><p>السائق: ${esc(row.arrival.driverName)} — السيارة: ${esc(row.arrival.vehiclePlate)}</p><div class="go-rows">${row.arrival.items.map((item) => `<div class="go-line"><strong>${esc(item.name)}</strong><span>الفعلي: ${esc(item.quantity)} ${esc(item.unit)}${item.difference ? ` — الفرق: ${esc(item.difference)}` : ""}</span></div>`).join("")}</div>`;
    }
    if (row.sampleCode)
      html += `<p class="go-notice">كود العينة: <strong>${esc(row.sampleCode)}</strong> — يستكمل المخزن الاستلام بهذا الكود.</p>`;
    if (
      row.sampleCode &&
      !reviewMode &&
      row.sample?.status === "REGISTERED_AT_GATE"
    )
      html +=
        '<button type="button" id="goHandoff" data-save>تسليم العينة للمخزن</button>';
    if (row.sample?.handed_to_warehouse_at)
      html += `<p>تسليم المخزن: ${esc(stamp(row.sample.handed_to_warehouse_at))}</p>`;
    if (row.document?.nonGoodsVisit)
      html += `<p>المستضيف: ${esc(row.request.hostName)} — الجهة: ${esc(row.request.organization || "—")}</p>`;
    if (reviewMode && row.status === "APPROVED")
      html +=
        '<div class="go-actions"><button type="button" id="goReopen" data-save>إعادة الطلب للمراجعة قبل الوصول</button></div>';
    if (
      reviewMode &&
      ["SUPPLIER", "SAMPLE"].includes(row.kind) &&
      row.document &&
      !row.document.pickingId &&
      ["APPROVED", "ADMITTED", "EXITED"].includes(row.status)
    )
      html +=
        '<form id="goBind"><label>رقم إذن الاستلام المعتمد للربط<input id="goBindId" placeholder="WH/IN/00001" required></label><button type="submit" data-save>تحديد إذن المستند والمرفقات</button></form>';
    if (
      ["APPROVED", "ADMITTED", "EXITED", "DISPATCHED"].includes(row.status) &&
      !row.document?.nonGoodsVisit
    )
      html += `<h3>${reviewMode ? "مرفقات موظف البوابة — معاينة وتحميل إلى Odoo" : "صور وإيصالات الشحنة"}</h3>${reviewMode ? '<p class="go-meta">هذه نفس المرفقات التي صورها موظف البوابة لهذا الطلب وحده. يمكنك تحميلها أو متابعة إرسالها إلى المستند المحدد.</p>' : '<div class="go-actions"><button type="button" id="goCamera" data-save>تصوير بالكاميرا</button><button type="button" id="goChooseFile" data-save>إرفاق صورة أو PDF</button></div><input type="file" id="goCameraInput" accept="image/jpeg,image/png" capture="environment" hidden><input type="file" id="goFileInput" accept="image/jpeg,image/png,application/pdf" hidden>'}<div id="goLocalPreview"></div><div class="go-files">${row.files.map((file) => `<div class="go-file"><div><strong>${esc(file.filename)}</strong><small>${esc(fileStatuses[file.status])}</small>${file.error ? `<small>${esc(file.error)}</small>` : ""}</div><button type="button" data-download="${esc(file.id)}">معاينة</button>${reviewMode ? `<button type="button" data-save-file="${esc(file.id)}">تحميل المرفق</button>` : ""}</div>`).join("") || '<p class="go-meta">لا توجد مرفقات محفوظة.</p>'}</div>`;
    if (row.arrival && !row.document?.nonGoodsVisit && reviewMode)
      html += `<div class="go-notice">${row.outbox.some((event) => event.status !== "SENT") ? "الحركة محفوظة. بعض المراسلات أو المرفقات تنتظر الإرسال إلى Odoo." : "المراسلات المرتبطة أُرسلت، والمرفقات غير المرتبطة تنتظر تحديد مستندها."}</div><button type="button" id="goRetry" data-save>إعادة إرسال المرفقات والمراسلات</button>`;
    if (row.arrival)
      html += row.outbox
        .filter((event) => event.status === "FAILED")
        .map(
          (event) =>
            `<p class="go-notice error">${esc(event.error)}<br>المحاولات: ${esc(event.attempts)} — المحاولة التالية: ${esc(stamp(event.next_attempt_at))}</p>`,
        )
        .join("");
    $("goDetail").innerHTML = html;
    restore(savedDraft);
    bindDetail(row);
    setOffline();
  }
  function selection() {
    return {
      poReference: $("goPo")?.value.trim() || "",
      pickingId: Number($("goPicking")?.value) || undefined,
      pickingReference: $("goPickingRef")?.value.trim() || undefined,
      confirmPartyMatch: $("goConfirmParty")?.checked === true,
      previewFingerprint: previewDocument?.fingerprint,
    };
  }
  function bindDetail(row) {
    for (const field of [$("goPo"), $("goPickingRef")].filter(Boolean))
      field.oninput = () => {
        previewDocument = null;
        $("goDocumentPreview")?.replaceChildren();
      };
    $("goShare").onclick = () =>
      run(async () => {
        const url = new URL("./operations.html", location.href);
        url.searchParams.set("request", row.id);
        url.searchParams.set("companyId", String(co()));
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url.href);
          message(
            "تم نسخ رابط الطلب. كل حساب يفتحه بالصلاحيات الخاصة به.",
            "success",
          );
        } else message(url.href);
      });
    if ($("goHandoff"))
      $("goHandoff").onclick = () =>
        run(async () => {
          await apiPost("/gate/user/samples/" + row.id + "/handoff", {
            companyId: co(),
          });
          renderDetail(await get("/" + row.id));
          message("تم تسليم العينة للمخزن.", "success");
        });
    if ($("goPicking")) {
      const picker = $("goPicking");
      picker.closest("label").hidden = !(
        row.kind === "SUPPLIER" ||
        (row.kind === "SAMPLE" && row.request.sampleWithPo)
      );
      picker.onchange = () => {
        $("goPickingRef").value = picker.value
          ? picker.selectedOptions[0].textContent
          : "";
        $("goPreview").click();
      };
    }
    document
      .querySelectorAll("[data-match]")
      .forEach(
        (box) =>
          (box.onchange = () =>
            (box.closest(".go-line").querySelector(".go-actual").hidden =
              box.checked)),
      );
    if ($("goPreview"))
      $("goPreview").onclick = () =>
        run(async () => {
          $("goDocumentPreview").innerHTML = "";
          const r = await post("/" + row.id + "/preview", selection());
          previewDocument = r.document;
          const picker = $("goPicking"),
            current = picker.value;
          picker.innerHTML =
            '<option value="">لم يحدد بعد — انتظار الربط</option>' +
            r.receipts
              .map(
                (receipt) =>
                  `<option value="${receipt.id}">${esc(receipt.name)}</option>`,
              )
              .join("");
          const chosen = String(r.document.pickingId || current);
          if ([...picker.options].some((option) => option.value === chosen))
            picker.value = chosen;
          $("goDocumentPreview").innerHTML =
            documentHtml(r.document) + lineHtml(r.document.lines, false);
          if (
            !row.request.partyId &&
            (row.kind === "SUPPLIER" ||
              (row.kind === "SAMPLE" && row.request.sampleWithPo))
          )
            $("goDocumentPreview").insertAdjacentHTML(
              "beforeend",
              '<label class="go-match go-notice"><input type="checkbox" id="goConfirmParty">راجعت اسم المورد والمنتج اللذين أرسلتهما البوابة وطابقتهما بأمر الشراء المعروض</label>',
            );
          message(
            "تم التحقق من المستند. راجع الإذن المحدد قبل الاعتماد.",
            "success",
          );
        });
    if ($("goReview"))
      $("goReview").onsubmit = (event) => {
        event.preventDefault();
        run(() => decide(row, "APPROVE"));
      };
    if ($("goReject"))
      $("goReject").onclick = () => run(() => decide(row, "REJECT"));
    if ($("goArrival"))
      $("goArrival").onsubmit = (event) => {
        event.preventDefault();
        run(async () => {
          const payload = draft();
          payload.items = payload.items.map((item) => ({
            lineId: Number(item.lineId),
            matched: item.matched,
            quantity: Number(item.quantity),
          }));
          payload.requestKey = key(row.id + ":arrive", payload);
          const result = await post("/" + row.id + "/arrive", payload);
          renderDetail(result);
          message(
            "تم حفظ حركة البوابة بنجاح. حالة إرسال المرفقات مستقلة عنها.",
            "success",
          );
          await refresh();
          void sync(row.id);
        });
      };
    if ($("goRetry")) $("goRetry").onclick = () => run(() => sync(row.id));
    if ($("goReopen"))
      $("goReopen").onclick = () =>
        run(async () => {
          const reason = prompt("سبب إعادة المراجعة:");
          if (!reason) return;
          renderDetail(await post("/" + row.id + "/reopen", { reason }));
          await refresh();
        });
    if ($("goBind"))
      $("goBind").onsubmit = (event) => {
        event.preventDefault();
        run(async () => {
          renderDetail(
            await post("/" + row.id + "/bind-document", {
              pickingReference: $("goBindId").value.trim(),
            }),
          );
          await sync(row.id);
        });
      };
    if ($("goCamera")) $("goCamera").onclick = () => $("goCameraInput").click();
    if ($("goChooseFile"))
      $("goChooseFile").onclick = () => $("goFileInput").click();
    for (const input of [$("goCameraInput"), $("goFileInput")].filter(Boolean))
      input.onchange = () => {
        const file = input.files?.[0];
        if (file) prepareUpload(row, file);
      };
    document
      .querySelectorAll("[data-download]")
      .forEach(
        (button) =>
          (button.onclick = () =>
            run(() => download(row.id, button.dataset.download))),
      );
    document.querySelectorAll("[data-save-file]").forEach((button) => {
      button.onclick = () =>
        run(async () => {
          const file = row.files.find(
            (file) => file.id === button.dataset.saveFile,
          );
          const blob = await fetchFile(row.id, file.id),
            url = URL.createObjectURL(blob);
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = file.filename;
          anchor.click();
          setTimeout(() => URL.revokeObjectURL(url), 30000);
        });
    });
  }
  async function decide(row, decision) {
    const payload = {
      ...selection(),
      decision,
      reason: $("goDecisionReason").value.trim(),
    };
    if (decision === "REJECT" && !payload.reason)
      throw Error("اكتب سبب الرفض أولًا.");
    payload.requestKey = key(row.id + ":decision", payload);
    renderDetail(await post("/" + row.id + "/decision", payload));
    message(
      decision === "APPROVE"
        ? "تم اعتماد الطلب وإبلاغ البوابة."
        : "تم رفض الطلب وإرسال السبب للبوابة.",
      "success",
    );
    await refresh();
  }
  async function fetchFile(id, fileId) {
    const headers =
      typeof getAuthHeaders === "function"
        ? getAuthHeaders({ json: false })
        : { Authorization: "Bearer " + getToken() };
    const response = await (
      typeof sessionFetch === "function" ? sessionFetch : fetch
    )(`${API_BASE_URL}${api}/${id}/attachments/${fileId}?companyId=${co()}`, {
      headers,
      cache: "no-store",
    });
    if (!response.ok)
      throw Error("تعذر تحميل المرفق أو ليست لديك صلاحية إليه.");
    return response.blob();
  }
  function showBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    objectUrls.add(url);
    const container = $("goLocalPreview");
    container.replaceChildren();
    if (blob.type.startsWith("image/")) {
      const image = document.createElement("img");
      image.src = url;
      image.alt = name;
      image.className = "go-attachment-preview";
      container.append(image);
    } else {
      const a = document.createElement("a");
      a.href = url;
      a.textContent = "فتح معاينة PDF: " + name;
      a.target = "_blank";
      a.rel = "noopener";
      container.append(a);
    }
  }
  async function download(id, fileId) {
    online();
    const blob = await fetchFile(id, fileId);
    showBlob(blob, "مرفق الشحنة");
  }
  function prepareUpload(row, file) {
    if (
      !["image/jpeg", "image/png", "application/pdf"].includes(file.type) ||
      file.size > 10485760
    ) {
      message(
        "اختر صورة JPEG أو PNG أو PDF بحجم لا يتجاوز 10 ميجابايت.",
        "error",
      );
      return;
    }
    showBlob(file, file.name);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "primary";
    button.textContent = "حفظ المرفق";
    button.dataset.save = "true";
    const attachmentId = crypto.randomUUID();
    button.onclick = () =>
      run(async () => {
        online();
        const body = new FormData();
        body.append("attachmentId", attachmentId);
        body.append("file", file);
        const headers =
          typeof getAuthHeaders === "function"
            ? getAuthHeaders({ json: false })
            : { Authorization: "Bearer " + getToken() };
        const response = await (
          typeof sessionFetch === "function" ? sessionFetch : fetch
        )(`${API_BASE_URL}${api}/${row.id}/attachments?companyId=${co()}`, {
          method: "POST",
          headers,
          body,
          cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok || !result.success)
          throw Error(result.message || "المرفق لم يُحفظ؛ أعد المحاولة.");
        renderDetail(result.data);
        message("المرفق محفوظ على الخادم.", "success");
        if (result.data.arrival) await sync(row.id);
      });
    $("goLocalPreview").append(document.createElement("br"), button);
    setOffline();
  }
  async function sync(id) {
    try {
      const result = await post("/" + id + "/sync");
      if (selected === id) renderDetail(result);
    } catch (error) {
      message(
        "الحركة محفوظة. تعذر تأكيد إرسال المرفقات إلى Odoo؛ استخدم إعادة الإرسال.",
        "error",
      );
    }
  }
  async function refresh() {
    const revision = ++generation,
      list = await get("", { status: $("goStatus").value });
    if (revision !== generation) return;
    rows = list;
    renderRequests();
    if (selected) {
      const activeRequest = selected;
      const row =
        list.find((row) => row.id === activeRequest) ||
        (await get("/" + activeRequest));
      if (selected !== activeRequest || revision !== generation) return;
      if (row) {
        const signature = JSON.stringify([
          row.status,
          row.document,
          row.files,
          row.outbox,
          row.sample,
          row.enteredAt,
          row.exitedAt,
        ]);
        if (signature !== detailSignature) renderDetail(row);
      }
    }
    if (!reviewMode) {
      const inside = await get("/inside");
      if (revision !== generation) return;
      $("goInside").innerHTML =
        inside
          .map(
            (row) =>
              `<div><span><strong>${esc(row.vehicle_plate)}</strong> — ${esc(row.driver_name)}<br><small>${esc(row.party_name)} · ${esc(stamp(row.entered_at))}</small></span><button type="button" data-exit="${esc(row.id)}" data-legacy="${row.legacy ? 1 : 0}" data-save>تسجيل خروج السيارة</button></div>`,
          )
          .join("") || '<p class="go-empty">لا توجد سيارات داخل الموقع.</p>';
      document.querySelectorAll("[data-exit]").forEach(
        (button) =>
          (button.onclick = () =>
            run(async () => {
              const id = button.dataset.exit;
              await post(
                (button.dataset.legacy === "1" ? "/legacy-visits" : "") +
                  "/" +
                  id +
                  "/exit",
                { requestKey: key(id + ":exit", {}) },
              );
              message("تم تسجيل خروج السيارة على حركة دخولها.", "success");
              await refresh();
              if (button.dataset.legacy !== "1")
                void post("/" + id + "/sync").catch(() =>
                  message(
                    "الخروج محفوظ؛ تعذر تأكيد إرسال مراسلته إلى Odoo.",
                    "error",
                  ),
                );
            })),
      );
    }
    $("goUpdated").textContent =
      "آخر تحديث: " + new Date().toLocaleTimeString("ar-EG");
    setOffline();
  }
  $("goRefresh").onclick = () => run(refresh);
  $("goStatus").onchange = () => run(refresh);
  if (!reviewMode) {
    $("goVisit").onsubmit = (event) => {
      event.preventDefault();
      run(async () => {
        const row = await post("/visits", {
          id: visitId,
          kind: $("goVisitKind").value,
          siteId: Number($("goVisitSite").value),
          personName: $("goPerson").value,
          organization: $("goOrganization").value,
          hostName: $("goHost").value,
          reason: $("goReason").value,
          vehiclePlate: $("goVisitPlate").value,
        });
        visitId = crypto.randomUUID();
        $("goVisit").reset();
        $("goVisitPanel").open = false;
        selected = row.id;
        renderDetail(row);
        message("تم تسجيل دخول الزيارة على الخادم.", "success");
        await refresh();
      });
    };
    $("goKind").onchange = () => {
      $("goSamplePoField").hidden = $("goKind").value !== "SAMPLE";
      $("goRoute").hidden = $("goKind").value !== "INTERNAL_TRANSFER";
    };
    $("goCreate").onsubmit = (event) => {
      event.preventDefault();
      run(async () => {
        const payload = {
          id: createId,
          siteId: Number($("goSite").value),
          kind: $("goKind").value,
          productName: $("goProductName").value,
          partyName: $("goPartyName").value,
          sampleWithPo: $("goSamplePo").checked,
          origin: $("goOrigin").value,
          destination: $("goDestination").value,
          description: $("goDescription").value,
        };
        const row = await post("", payload);
        createId = crypto.randomUUID();
        $("goCreate").reset();
        $("goKind").onchange();
        $("goNew").open = false;
        selected = row.id;
        renderDetail(row);
        message("تم حفظ الطلب وإرساله للمتابعة.", "success");
        await refresh();
      });
    };
  }
  window.addEventListener("offline", setOffline);
  window.addEventListener("online", () => {
    setOffline();
    void run(refresh);
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
  });
  $("goInstall").onclick = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      installPrompt = null;
    } else
      message(
        "من قائمة المتصفح اختر تثبيت التطبيق أو إضافة إلى الشاشة الرئيسية. على iPhone استخدم قائمة المشاركة.",
      );
  };
  document.addEventListener("company-context-changed", () => {
    selected = null;
    detailSignature = "";
    $("goDetail").innerHTML =
      '<p class="go-empty">اختر طلبًا من الشركة الحالية.</p>';
    void run(start);
  });
  async function start() {
    const caps = await get("/capabilities");
    if ((reviewMode && !caps.canApprove) || (!reviewMode && !caps.canRegister))
      throw Error("ليست لديك صلاحية هذه الشاشة.");
    if (!reviewMode) {
      const sites = await get("/sites");
      $("goSite").innerHTML =
        '<option value="">اختر الموقع</option>' +
        sites
          .map(
            (site) => `<option value="${site.id}">${esc(site.name)}</option>`,
          )
          .join("");
      $("goVisitSite").innerHTML = $("goSite").innerHTML;
      const savedSite = localStorage.getItem("gate-site:" + co());
      if (sites.some((site) => String(site.id) === savedSite))
        $("goSite").value = savedSite;
      else if (sites.length === 1) $("goSite").value = String(sites[0].id);
      $("goVisitSite").value = $("goSite").value;
      $("goSite").onchange = () => {
        localStorage.setItem("gate-site:" + co(), $("goSite").value);
        $("goVisitSite").value = $("goSite").value;
      };
    }
    await refresh();
    const requestedId = new URL(location.href).searchParams.get("request");
    if (!selected && requestedId) await select(requestedId);
  }
  if ("serviceWorker" in navigator)
    navigator.serviceWorker
      .register("./service-worker.js", { scope: "./" })
      .catch(() => {});
  setOffline();
  void run(start);
  setInterval(() => {
    if (!busy && !document.hidden && navigator.onLine)
      refresh().catch(() => {
        $("goUpdated").textContent =
          "تعذر التحديث؛ اضغط تحديث بعد التأكد من الاتصال.";
      });
  }, 5000);
})().catch((error) => {
  const main = document.createElement("main");
  main.className = "gate-online";
  const notice = document.createElement("p");
  notice.className = "go-notice error";
  notice.textContent = error.message || "تعذر فتح مركز البوابة.";
  main.append(notice);
  document.body.replaceChildren(main);
});
