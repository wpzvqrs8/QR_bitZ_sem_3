import java.util.ArrayList;
import java.util.List;

public class Course {
    private final String title;
    private final List<String> students = new ArrayList<>();

    public Course(String title) {
        this.title = title;
    }

    public void enroll(String name) {
        students.add(name);
    }

    public static void main(String[] args) {
        Course course = new Course("FSD Lab");
        course.enroll("Rohan");
        System.out.println("Course: " + course.title + " -> " + course.students.size());
    }
}
