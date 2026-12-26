// Fills in the check-in card from the /record-visit or /card response.
(() => {
  const SVG = "http://www.w3.org/2000/svg";
  const CLOUD =
    "M22 64a20 20 0 0 1-2-39.9A17 17 0 0 1 46 14 25 25 0 0 1 83 27 19 19 0 0 1 80 64Z";
  const byId = (id) => document.getElementById(id);

  function svg(tag, attributes, ...children) {
    const element = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    element.append(...children);
    return element;
  }

  // A hole through the card: the page color, with the card's edge casting a shadow at the top.
  function hole(number, isNew) {
    const clipId = `punch-${number}`;
    return svg(
      "g",
      isNew ? { class: "punch-new" } : {},
      svg("clipPath", { id: clipId }, svg("path", { d: CLOUD })),
      svg("path", { d: CLOUD, class: "punch-edge" }),
      svg(
        "g",
        { "clip-path": `url(#${clipId})` },
        svg("path", { d: CLOUD, class: "punch-hole", transform: "translate(0 6)" })
      )
    );
  }

  function outline(number, goal, punches, showNumber) {
    const group = svg(
      "g",
      {},
      svg("path", {
        d: CLOUD,
        class: goal ? "punch-goal" : "punch-open",
        fill: goal ? punches.goalBackground : "none",
      })
    );
    if (goal || showNumber) {
      group.append(
        svg("text", { x: 50, y: 50, fill: goal ? punches.goalForeground : "currentColor" }, String(number))
      );
    }
    return group;
  }

  function columnsFor(count) {
    if (count < 6) return 5;
    if (count < 8) return 4;
    return count < 16 ? 6 : 7;
  }

  function drawPunches(card) {
    const { from, goal } = card.punches;
    const count = goal - from + 1;
    const container = byId("cardPunches");
    container.style.setProperty("--columns", columnsFor(count));
    container.setAttribute("aria-label", `${card.visits - from + 1} of ${count} punched`);
    container.replaceChildren(
      ...Array.from({ length: count }, (_, i) => from + i).map((number) =>
        svg(
          "svg",
          { viewBox: "0 2 104 66", "aria-hidden": "true" },
          number <= card.visits
            ? hole(number, number === card.visits && card.status === "checkedIn")
            : outline(number, number === goal, card.punches, count < 16)
        )
      )
    );
  }

  function subtitleText(card) {
    if (card.status === "viewing") {
      return card.lastVisit.startsWith("Today")
        ? "You’re checked in for today."
        : "Tap the tag at the house to check in.";
    }
    if (card.status === "alreadyCheckedIn") return "Today’s visit was already counted.";
    return card.checkedInAt;
  }

  function progressText({ visits, punches }) {
    const left = punches.goal - visits;
    if (left === 0) return `You’ve reached ${visits} visits`;
    return `${left} more ${left === 1 ? "visit" : "visits"} to ${punches.goalName || punches.goal}`;
  }

  function titleText(card, firstName) {
    if (card.status === "viewing") return `Hi, ${firstName}`;
    if (card.status === "alreadyCheckedIn") return "You’re already checked in";
    if (card.visits === 1) return `Welcome, ${firstName}`;
    if (card.visits === card.level.startsAt) return `You’re now a ${card.level.name}`;
    if (card.visits === card.punches.goal) return `That’s ${card.visits} visits, ${firstName}`;
    return `You’re checked in, ${firstName}`;
  }

  function element(tag, ...children) {
    const node = document.createElement(tag);
    node.append(...children);
    return node;
  }

  function monthCloud(visits, name) {
    const cloud = svg(
      "svg",
      { viewBox: "0 2 104 66", role: "img", "aria-label": `${visits} ${visits === 1 ? "visit" : "visits"} in` },
      svg("path", { d: CLOUD, class: visits ? "month-visited" : "punch-open", fill: "none" })
    );
    if (visits) cloud.append(svg("text", { x: 50, y: 52 }, String(visits)));
    return element("li", cloud, name);
  }

  function yearSection(year) {
    const section = byId("yearTemplate").content.firstElementChild.cloneNode(true);
    const find = (name) => section.querySelector(`.${name}`);
    find("year-title").textContent = `Your ${year.year}`;
    find("year-visits").textContent =
      year.visits === 1 ? "You came by once" : `You came by ${year.visits} times`;
    find("year-rank").hidden = !year.percentBeaten;
    find("year-rank").textContent =
      year.percentBeaten === 100
        ? "That’s more than any other guest."
        : `That’s more than ${year.percentBeaten}% of guests.`;
    const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    find("year-months").replaceChildren(...year.months.map((visits, i) => monthCloud(visits, names[i])));
    find("year-facts").replaceChildren(
      ...year.facts.map(({ label, value }) => element("div", element("dt", label), element("dd", value)))
    );
    return section;
  }

  window.showCheckInCard = (card) => {
    byId("cardTitle").textContent = titleText(card, card.name.split(" ")[0]);
    byId("cardSubtitle").textContent = subtitleText(card);
    byId("cardName").textContent = card.name;
    byId("cardVisits").textContent = card.visits;
    byId("cardLevel").textContent = card.level.name;
    byId("cardLastVisit").textContent = card.lastVisit || "This is your first";
    byId("cardProgress").textContent = progressText(card);
    drawPunches(card);

    byId("card").style.backgroundColor = card.level.background;
    byId("card").style.color = card.level.foreground;
    byId("cardPanels").hidden = true;
    byId("cardDetails").hidden = false;
    // An extra: the card should still show without it, e.g. on a page saved by an older version.
    try {
      byId("cardYears").replaceChildren(...(card.years || []).map(yearSection));
    } catch (err) {
      console.warn("Could not show the years in review.", err);
    }
    byId("cardTitle").focus();
    window.scrollTo(0, 0);
  };
})();
