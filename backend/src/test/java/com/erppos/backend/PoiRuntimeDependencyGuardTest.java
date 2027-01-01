package com.erppos.backend;

import org.junit.jupiter.api.Test;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * commons-compress (lectura de Excel con Apache POI) necesita commons-lang3 en ejecución. Declararlo como dependencia de
 * prueba tiene prioridad sobre la transitiva: las pruebas pasarían y el JAR se empaquetaría sin la librería.
 */
class PoiRuntimeDependencyGuardTest {
    @Test
    void commonsLang3IsNeverDeclaredWithAScopeThatLeavesItOutOfTheJar() throws Exception {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        NodeList dependencies = factory.newDocumentBuilder().parse(new File("pom.xml")).getElementsByTagName("dependency");

        List<String> excluded = new ArrayList<>();
        for (int index = 0; index < dependencies.getLength(); index++) {
            Element dependency = (Element) dependencies.item(index);
            String scope = text(dependency, "scope");
            if ("commons-lang3".equals(text(dependency, "artifactId")) && (scope.equals("test") || scope.equals("provided"))) {
                excluded.add(scope);
            }
        }

        assertEquals(List.of(), excluded, "commons-lang3 quedaría fuera del JAR: quita el scope de su declaración en pom.xml");
    }

    private static String text(Element parent, String tag) {
        NodeList nodes = parent.getElementsByTagName(tag);
        return nodes.getLength() == 0 ? "" : nodes.item(0).getTextContent().trim();
    }
}
