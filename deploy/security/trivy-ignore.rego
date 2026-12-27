# Exceptions Trivy, limitées à une règle ET une ressource précises. Toute entrée est justifiée.
package trivy

import rego.v1

default ignore := false

# KSV-0109 (secret dans une ConfigMap) : faux positif. postgres-init contient un script SQL qui
# cite le mot "PASSWORD" avec une variable (:'pass') ; les valeurs viennent du Secret.
ignore if {
	input.ID == "KSV-0109"
	contains(input.Message, "postgres-init")
}
