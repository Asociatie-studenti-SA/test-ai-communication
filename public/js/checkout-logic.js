function trimmedString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function deepCopy(value) {
  if (Array.isArray(value)) {
    return value.map((item) => deepCopy(item));
  }
  if (value !== null && typeof value === "object") {
    const copy = {};
    for (const key of Object.keys(value)) {
      copy[key] = deepCopy(value[key]);
    }
    return copy;
  }
  return value;
}

export function validateCustomer(form, mode) {
  const source = form !== null && typeof form === "object" ? form : {};
  const errors = {};

  const name = trimmedString(source.name);
  if (name.length < 2 || name.length > 60) {
    errors.name = "Name must be 2 to 60 characters";
  }

  const phone = trimmedString(source.phone);
  const digitCount = (phone.match(/[0-9]/g) || []).length;
  if (!/^\+?[0-9 ]{7,16}$/.test(phone) || digitCount < 7 || digitCount > 15) {
    errors.phone = "Phone must have 7 to 15 digits";
  }

  if (mode === "delivery") {
    const address = trimmedString(source.address);
    if (address.length < 5 || address.length > 200) {
      errors.address = "Address must be 5 to 200 characters";
    }
  }

  if (source.payment !== "cash" && source.payment !== "card") {
    errors.payment = "Payment must be cash or card";
  }

  if (mode !== "delivery" && mode !== "pickup") {
    errors.mode = "Mode must be delivery or pickup";
  }

  return { ok: Object.keys(errors).length === 0, errors };
}

export function buildOrderPayload(cart, form) {
  const safeCart = cart !== null && typeof cart === "object" ? cart : {};
  const safeForm = form !== null && typeof form === "object" ? form : {};
  const mode = safeCart.mode === "pickup" ? "pickup" : "delivery";
  const rawItems = Array.isArray(safeCart.items) ? safeCart.items : [];
  
  const items = [];
  for (const item of rawItems) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    items.push({
      pizzaId: item.pizzaId,
      size: item.size,
      extras: Array.isArray(item.extras) ? deepCopy(item.extras) : [],
      qty: item.qty,
    });
  }

  return {
    customer: {
      name: trimmedString(safeForm.name),
      phone: trimmedString(safeForm.phone),
      address: mode === "delivery" ? trimmedString(safeForm.address) : null,
    },
    mode,
    payment: safeForm.payment,
    items,
  };
}
