/* Employee categories (Project-based, Non-project, Intern, Full-time …), each
 * with its own ID series. Edited from HR Settings → General → Employee ID
 * format, picked on Add employee. */

export interface EmployeeCategory {
  id: string
  name: string
  prefix: string
  separator: string
  digits: number
  next_number: number
  is_active: boolean
  is_default: boolean
  next_code: string
  employees: number
}
