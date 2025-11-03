import "clsx";
import { y as ensure_array_like, z as bind_props, F as attr_class } from "../../chunks/index.js";
import { e as escape_html } from "../../chunks/context.js";
import { j as fallback } from "../../chunks/utils2.js";
function Header($$renderer) {
  $$renderer.push(`<header class="flex items-center gap-4 bg-neutral-900 border-b-2 border-black p-4"><img src="/PrimaryLogoUIndy_Stacked_Red.png" alt="UIndy Logo" class="h-12"/></header>`);
}
function FilterBar($$renderer) {
  $$renderer.push(`<section class="flex justify-between items-center px-8 py-3 bg-gray-100 border-y-2 border-[#a51d36] text-sm font-roboto flex-wrap"><div class="flex items-center space-x-3"><label for="capte-year" class="font-bold">CAPTE YEAR:</label> <select id="capte-year" class="rounded border border-gray-300 px-2 py-1">`);
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`Select Year`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`2024`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`2025`);
  });
  $$renderer.push(`</select></div> <div class="flex items-center space-x-3 mt-2 sm:mt-0"><label for="semester">Semester:</label> <select id="semester" class="rounded border border-gray-300 px-2 py-1">`);
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`Select Semester`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`Fall`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`Spring`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`Summer`);
  });
  $$renderer.push(`</select> <label for="course-year">Year:</label> <select id="course-year" class="rounded border border-gray-300 px-2 py-1">`);
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`Select Year`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`1`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`2`);
  });
  $$renderer.option({}, ($$renderer2) => {
    $$renderer2.push(`3`);
  });
  $$renderer.push(`</select></div></section>`);
}
function Alerts($$renderer, $$props) {
  let alerts = fallback($$props["alerts"], () => [], true);
  $$renderer.push(`<section class="flex flex-wrap justify-center gap-5 my-6"><!--[-->`);
  const each_array = ensure_array_like(alerts);
  for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
    let alert = each_array[$$index];
    $$renderer.push(`<div class="bg-[#a51d36] text-white font-bold text-center rounded-xl shadow-md px-6 py-4 w-32"><div class="text-2xl">${escape_html(alert.value)}</div> <span class="block text-sm font-normal">${escape_html(alert.label)}</span></div>`);
  }
  $$renderer.push(`<!--]--></section>`);
  bind_props($$props, { alerts });
}
function Tabs($$renderer, $$props) {
  let activeTab = $$props["activeTab"];
  let accreditation = fallback($$props["accreditation"], () => [], true);
  let courses = fallback($$props["courses"], () => [], true);
  $$renderer.push(`<section class="w-11/12 mx-auto mt-6"><div class="flex justify-center gap-3 mb-4"><button${attr_class("px-4 py-2 rounded-md text-sm font-semibold transition", void 0, {
    "bg-[#a51d36]": activeTab === "accreditation",
    "text-white": activeTab === "accreditation",
    "bg-gray-200": activeTab !== "accreditation"
  })}>Accreditation</button> <button${attr_class("px-4 py-2 rounded-md text-sm font-semibold transition", void 0, {
    "bg-[#a51d36]": activeTab === "course",
    "text-white": activeTab === "course",
    "bg-gray-200": activeTab !== "course"
  })}>Course</button></div> `);
  if (activeTab === "accreditation") {
    $$renderer.push("<!--[-->");
    $$renderer.push(`<table class="w-full border-collapse bg-white rounded-lg shadow"><thead class="bg-[#a51d36] text-white"><tr><th class="p-3 text-left">Accreditation Code</th><th class="p-3 text-left">Description</th><th class="p-3 text-left">Status</th><th class="p-3 text-left">Linked Courses</th></tr></thead><tbody><!--[-->`);
    const each_array = ensure_array_like(accreditation);
    for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
      let item = each_array[$$index];
      $$renderer.push(`<tr class="border-b hover:bg-gray-50"><td class="p-3">${escape_html(item.code)}</td><td class="p-3">${escape_html(item.desc)}</td><td class="p-3">${escape_html(item.status)}</td><td class="p-3">${escape_html(item.linked)}</td></tr>`);
    }
    $$renderer.push(`<!--]--></tbody></table>`);
  } else {
    $$renderer.push("<!--[!-->");
    $$renderer.push(`<table class="w-full border-collapse bg-white rounded-lg shadow"><thead class="bg-[#a51d36] text-white"><tr><th class="p-3 text-left">Course Code</th><th class="p-3 text-left">Course Title</th><th class="p-3 text-left">Instructor</th><th class="p-3 text-left">Accreditation Links</th></tr></thead><tbody><!--[-->`);
    const each_array_1 = ensure_array_like(courses);
    for (let $$index_1 = 0, $$length = each_array_1.length; $$index_1 < $$length; $$index_1++) {
      let c = each_array_1[$$index_1];
      $$renderer.push(`<tr class="border-b hover:bg-gray-50"><td class="p-3">${escape_html(c.code)}</td><td class="p-3">${escape_html(c.title)}</td><td class="p-3">${escape_html(c.instructor)}</td><td class="p-3">${escape_html(c.links)}</td></tr>`);
    }
    $$renderer.push(`<!--]--></tbody></table>`);
  }
  $$renderer.push(`<!--]--></section>`);
  bind_props($$props, { activeTab, accreditation, courses });
}
function Overview($$renderer, $$props) {
  let overview = fallback($$props["overview"], () => [], true);
  $$renderer.push(`<section class="w-11/12 mx-auto my-10"><h3 class="text-[#a51d36] text-lg font-semibold mb-2">Accreditation Overview</h3> <table class="w-full border-collapse bg-white rounded-lg shadow"><thead class="bg-[#a51d36] text-white"><tr><th class="p-3 text-left">Standard</th><th class="p-3 text-left">Criteria</th><th class="p-3 text-left">Status</th><th class="p-3 text-left">Last Updated</th></tr></thead><tbody><!--[-->`);
  const each_array = ensure_array_like(overview);
  for (let $$index = 0, $$length = each_array.length; $$index < $$length; $$index++) {
    let o = each_array[$$index];
    $$renderer.push(`<tr class="border-b hover:bg-gray-50"><td class="p-3">${escape_html(o.standard)}</td><td class="p-3">${escape_html(o.criteria)}</td><td class="p-3">${escape_html(o.status)}</td><td class="p-3">${escape_html(o.updated)}</td></tr>`);
  }
  $$renderer.push(`<!--]--></tbody></table></section>`);
  bind_props($$props, { overview });
}
function _page($$renderer, $$props) {
  $$renderer.component(($$renderer2) => {
    let activeTab = "accreditation";
    const alerts = [
      { value: 12, label: "Unmet Criteria" },
      { value: 21, label: "Courses Linked" },
      { value: 5, label: "Pending Reviews" },
      { value: 13, label: "Updated" },
      { value: 2, label: "In Progress" }
    ];
    const accreditation = [
      {
        code: "CAPTE 1A",
        desc: "Faculty Qualifications",
        status: "Met",
        linked: "PT101, PT202"
      },
      {
        code: "CAPTE 2B",
        desc: "Clinical Experience Standards",
        status: "Unmet",
        linked: "PT303"
      }
    ];
    const courses = [
      {
        code: "PT101",
        title: "Introduction to PT",
        instructor: "Dr. Smith",
        links: "CAPTE 1A, 2B"
      },
      {
        code: "PT202",
        title: "Patient Care Principles",
        instructor: "Dr. Johnson",
        links: "CAPTE 1A"
      }
    ];
    const overview = [
      {
        standard: "Standard 1",
        criteria: "Program Mission & Goals",
        status: "Met",
        updated: "2024-09-12"
      },
      {
        standard: "Standard 2",
        criteria: "Faculty Performance",
        status: "Unmet",
        updated: "2024-09-15"
      }
    ];
    let $$settled = true;
    let $$inner_renderer;
    function $$render_inner($$renderer3) {
      Header($$renderer3);
      $$renderer3.push(`<!----> `);
      FilterBar($$renderer3);
      $$renderer3.push(`<!----> `);
      Alerts($$renderer3, { alerts });
      $$renderer3.push(`<!----> `);
      Tabs($$renderer3, {
        accreditation,
        courses,
        get activeTab() {
          return activeTab;
        },
        set activeTab($$value) {
          activeTab = $$value;
          $$settled = false;
        }
      });
      $$renderer3.push(`<!----> `);
      Overview($$renderer3, { overview });
      $$renderer3.push(`<!---->`);
    }
    do {
      $$settled = true;
      $$inner_renderer = $$renderer2.copy();
      $$render_inner($$inner_renderer);
    } while (!$$settled);
    $$renderer2.subsume($$inner_renderer);
  });
}
export {
  _page as default
};
