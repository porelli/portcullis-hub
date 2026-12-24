package uiroute

// Entries is the route table, for the external test (it imports doctor,
// which imports this package).
func Entries() [][2]string {
	out := make([][2]string, len(table))
	for i, e := range table {
		out[i] = [2]string{e.hash, e.to}
	}
	return out
}
