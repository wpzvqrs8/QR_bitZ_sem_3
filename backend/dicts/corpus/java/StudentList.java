import java.util.ArrayList;
import java.util.List;
import java.util.Scanner;

public class StudentList {
    private final List<String> names = new ArrayList<>();

    public void addName(String name) {
        if (name != null && !name.isBlank()) {
            names.add(name.trim());
        }
    }

    public List<String> getNames() {
        return new ArrayList<>(names);
    }

    public static void main(String[] args) {
        StudentList list = new StudentList();
        try (Scanner scanner = new Scanner(System.in)) {
            list.addName(scanner.nextLine());
        }
        System.out.println("Students: " + list.getNames());
    }
}
