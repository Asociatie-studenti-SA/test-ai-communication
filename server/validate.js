// PizzaSwarm validation (SPEC section 6).
//
// Error precedence in validateCustomer (first failure wins):
//   1. BAD_MODE    (field "mode")           - mode is not "delivery"/"pickup"
//   2. BAD_NAME    (field "customer.name")  - not a plain object, or name not a
//                                             string, or trimmed length <2 or >60
//   3. BAD_PHONE   (field "customer.phone") - phone not a string, or trimmed
//                                             value does not match
//                                             /^\+?[0-9 ]{7,16}$/, or digit
//                                             count <7 or >15
//   4. BAD_ADDRESS (field "customer.address") - delivery only: address not a
//                                             string, or trimmed length <5 or
//                                             >200. For pickup the address is
//                                             ignored entirely and normalized
//                                             to null.

export class ValidationError extends Error {
  constructor(code, message, field) {
    super(message);
    this.name = "ValidationError";
    this.code = code;
    this.field = field;
  }
}

export function validateMode(mode) {
  if (mode !== "delivery" && mode !== "pickup") {
    throw new ValidationError("BAD_MODE", 'Mode must be "delivery" or "pickup"', "mode");
  }
  return mode;
}

export function validatePayment(payment) {
  if (payment !== "cash" && payment !== "card") {
    throw new ValidationError("BAD_PAYMENT", 'Payment must be "cash" or "card"', "payment");
  }
  return payment;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function validateCustomer(customer, mode) {
  // 1. BAD_MODE
  validateMode(mode);

  // 2. BAD_NAME
  if (!isPlainObject(customer) || typeof customer.name !== "string") {
    throw new ValidationError(
      "BAD_NAME",
      "Name must be a string with 2 to 60 characters",
      "customer.name",
    );
  }
  const name = customer.name.trim();
  if (name.length < 2 || name.length > 60) {
    throw new ValidationError(
      "BAD_NAME",
      "Name must be a string with 2 to 60 characters",
      "customer.name",
    );
  }

  // 3. BAD_PHONE
  if (typeof customer.phone !== "string") {
    throw new ValidationError("BAD_PHONE", "Phone must have 7 to 15 digits", "customer.phone");
  }
  const phone = customer.phone.trim();
  const digitCount = phone.replace(/\D/g, "").length;
  if (!/^\+?[0-9 ]{7,16}$/.test(phone) || digitCount < 7 || digitCount > 15) {
    throw new ValidationError("BAD_PHONE", "Phone must have 7 to 15 digits", "customer.phone");
  }

  // 4. BAD_ADDRESS (delivery only; pickup ignores address entirely)
  if (mode === "pickup") {
    return { name, phone, address: null };
  }
  if (typeof customer.address !== "string") {
    throw new ValidationError(
      "BAD_ADDRESS",
      "Address is required for delivery and must have 5 to 200 characters",
      "customer.address",
    );
  }
  const address = customer.address.trim();
  if (address.length < 5 || address.length > 200) {
    throw new ValidationError(
      "BAD_ADDRESS",
      "Address is required for delivery and must have 5 to 200 characters",
      "customer.address",
    );
  }
  return { name, phone, address };
}
